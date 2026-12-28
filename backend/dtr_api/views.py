import calendar
import logging
from decimal import Decimal, InvalidOperation

from rest_framework import viewsets, status
from rest_framework.decorators import api_view, permission_classes, action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from django.utils import timezone
from datetime import timedelta
from django.db import transaction, IntegrityError
from django.core.cache import cache
import json

logger = logging.getLogger(__name__)

from django.shortcuts import get_object_or_404
from django.http import HttpResponse
from googleapiclient.errors import HttpError
from . import drive_client
from . import supabase_client
from django.http import HttpResponseRedirect
from .models import Employee, DTRBatch, SyncLog, FundPayment, SheetsSyncState, Attachment, TreasuryTransaction
from .models import AttendanceRecord, AttendanceAnomaly, EmployeeTardinessRecord, DTREndpoint
from django.db.models import F
from .serializers import EmployeeSerializer, DTRBatchSerializer, FundPaymentSerializer, AttachmentSerializer, TreasuryTransactionSerializer
from .serializers import AttendanceRecordSerializer, AttendanceAnomalySerializer, DTREndpointSerializer
from . import sheets_sync
from .permissions import IsSuperAdmin, CanIssueQRCards, CanManageEmployees, CanManageDTR, CanManageFunds, CanAccessAttachment, CanScanAttendance, IsAuthenticatedAndActive, IsOfficer
from rest_framework.exceptions import NotFound, ValidationError
from django.db import transaction
from .models import ActivityLog
from rest_framework.decorators import throttle_classes
from rest_framework.throttling import ScopedRateThrottle

# ─── Throttle Classes ──────────────────────────────────────────────────────────
class AttendanceLiveThrottle(ScopedRateThrottle):
    scope = 'attendance_live'

class AttendanceAnomaliesThrottle(ScopedRateThrottle):
    scope = 'attendance_anomalies'

class AttendanceStatsThrottle(ScopedRateThrottle):
    scope = 'attendance_stats'

class AttendanceHistoryThrottle(ScopedRateThrottle):
    scope = 'attendance_history'

class DashboardThrottle(ScopedRateThrottle):
    scope = 'dashboard_view'

class TreasurySummaryThrottle(ScopedRateThrottle):
    scope = 'treasury_summary'


def perform_employee_swap(request_data, replaced_id, replaced_local_id, user):
    with transaction.atomic():
        old_employee = None
        if replaced_id:
            old_employee = Employee.objects.select_for_update().filter(id=replaced_id).first()
        if not old_employee and replaced_local_id:
            old_employee = Employee.objects.select_for_update().filter(local_id=replaced_local_id).first()

        if old_employee is None:
            raise NotFound("Employee to be replaced was not found.")
        if not old_employee.is_active:
            raise ValidationError({"replaced_employee_id": "Employee is already archived or replaced."})

        data = {
            k: v for k, v in dict(request_data).items()
            if k not in ('replaced_employee_id', 'replaced_local_id', 'localId', 'id', 'start')
        }
        data.update({
            'duty': old_employee.duty,
            'office': old_employee.office,
            'start_date': request_data.get('start_date') or request_data.get('start') or timezone.localdate(),
        })
        # Validate the newcomer first so a bad name never leaves the old
        # employee archived with nobody replacing them.
        serializer = EmployeeSerializer(data=data)
        serializer.is_valid(raise_exception=True)

        old_employee.is_active = False
        old_employee.end_date = timezone.localdate()
        if hasattr(old_employee, 'user_profile') and old_employee.user_profile.user:
            old_employee.user_profile.user.is_active = False
            old_employee.user_profile.user.save()
        old_employee.save()

        new_employee = serializer.save()

        if hasattr(old_employee, 'user_profile') and old_employee.user_profile.user:
            ActivityLog.objects.create(
                user=old_employee.user_profile.user,
                action="Employee Replaced",
                description=f"Account archived and replaced by {new_employee.name}."
            )

    from .models import SheetsSyncState
    from . import sheets_sync
    SheetsSyncState.mark_dirty()
    try:
        sheets_sync.run_sync_if_needed()
    except Exception as exc:
        logger.warning("Inline sheet sync failed (non-fatal): %s", exc)

    return Response({
        "new_employee": EmployeeSerializer(new_employee).data,
        "replaced_employee": EmployeeSerializer(old_employee).data
    }, status=status.HTTP_201_CREATED)

class EmployeeViewSet(viewsets.ModelViewSet):
    serializer_class = EmployeeSerializer

    def get_permissions(self):
        """
        Permission tiers:
        - list / retrieve        → IsAuthenticated (all roles can read)
        - create / update        → CanManageEmployees (SuperAdmin, President, VP)
        - destroy (archive/soft) → CanManageEmployees (President/VP can archive departing members)
        - hard_delete (custom)   → IsSuperAdmin only (irreversible, permanent)
        """
        if self.action == 'hard_delete':
            return [IsSuperAdmin()]
        if self.action in ('create', 'update', 'partial_update', 'destroy', 'restore'):
            return [CanManageEmployees()]
        return [IsAuthenticated()]

    def create(self, request, *args, **kwargs):
        data = {k: v for k, v in request.data.items()
                if k not in ('replaced_employee_id', 'replaced_local_id')}
        replaced_id = request.data.get('replaced_employee_id')
        replaced_local_id = request.data.get('replaced_local_id')
        if replaced_id or replaced_local_id:
            return perform_employee_swap(data, replaced_id, replaced_local_id, request.user)
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        # NOTE: user_profile is joined here to avoid N+1 queries on the
        # EmployeeSerializer's `role` field (employee.user_profile.role).
        qs = Employee.objects.select_related('user_profile').all()
        active_param = self.request.query_params.get('active', None)
        if active_param == 'true':
            qs = qs.filter(is_active=True)
        elif active_param == 'false':
            qs = qs.filter(is_active=False)
        return qs

    def perform_create(self, serializer):
        super().perform_create(serializer)
        cache.delete('employees_list')

    def perform_update(self, serializer):
        super().perform_update(serializer)
        cache.delete('employees_list')

    def perform_destroy(self, instance):
        super().perform_destroy(instance)
        cache.delete('employees_list')

    def destroy(self, request, *args, **kwargs):
        """Soft-delete (archive): sets is_active=False and disables the linked User account.
        President and VP can perform this for routine member departures.
        Use hard_delete (SuperAdmin only) for permanent removal."""
        employee = self.get_object()
        end_date = request.data.get('end_date', None)
        employee.is_active = False
        if end_date:
            employee.end_date = end_date
        employee.save()
        if hasattr(employee, 'user_profile') and employee.user_profile.user:
            employee.user_profile.user.is_active = False
            employee.user_profile.user.save()
        cache.delete('employees_list')
        return Response({'status': 'archived'}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['patch'], url_path='restore')
    def restore(self, request, pk=None):
        """Re-activate an archived employee and their linked user account (SuperAdmin / CanManageEmployees)."""
        employee = self.get_object()
        employee.is_active = True
        employee.end_date = None
        employee.save()
        if hasattr(employee, 'user_profile') and employee.user_profile.user:
            employee.user_profile.user.is_active = True
            employee.user_profile.user.save()
        cache.delete('employees_list')
        return Response({'status': 'restored'}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['delete'], url_path='hard-delete')
    def hard_delete(self, request, pk=None):
        """Permanent removal of the Employee record (SuperAdmin only).
        The linked User account is completely deleted as requested.
        Fund payments become orphaned rows with employee=NULL, still visible in the Fund Tracker.
        """
        employee = self.get_object()
        if employee.is_active:
            return Response({'error': 'Archive this employee before deleting them permanently.'},
                            status=status.HTTP_400_BAD_REQUEST)
        # Delete the linked User account completely
        if hasattr(employee, 'user_profile') and employee.user_profile.user:
            user = employee.user_profile.user
            user.delete()
        # Deleting the Employee now leaves FundPayment.employee = NULL (SET_NULL)
        # preserving all historical payment records.
        employee.delete()
        cache.delete('employees_list')
        return Response({'status': 'deleted'}, status=status.HTTP_200_OK)


class DTRBatchViewSet(viewsets.ModelViewSet):
    queryset = DTRBatch.objects.all()
    serializer_class = DTRBatchSerializer

    def get_permissions(self):
        """Only DTR managers can read or write DTR batches."""
        return [CanManageDTR()]

    def create(self, request, *args, **kwargs):
        data = request.data.copy()
        employees_data = data.pop('employees', [])
        batch = DTRBatch(
            label=data.get('label', ''),
            month=data.get('month', 1),
            year=data.get('year', 2024),
            cutoff=data.get('cutoff', 1),
            local_id=data.get('local_id', None),
        )
        batch.set_employees(employees_data)
        batch.save()
        return Response(DTRBatchSerializer(batch).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        batch = self.get_object()
        data = request.data.copy()
        employees_data = data.pop('employees', None)
        batch.label = data.get('label', batch.label)
        batch.month = data.get('month', batch.month)
        batch.year = data.get('year', batch.year)
        batch.cutoff = data.get('cutoff', batch.cutoff)
        if employees_data is not None:
            batch.set_employees(employees_data)
        batch.save()
        return Response(DTRBatchSerializer(batch).data)


# ── HIGHEST HARM: fund payment write path ─────────────────────────────────────
_FUND_MAX_AMOUNT = Decimal('9999.99')  # FundPayment.amount is max_digits=6, decimal_places=2


def _clean_fund_payment_fields(year, month, cutoff, amount):
    """
    Validate and normalise fund payment fields.
    Returns (year:int, month:int 1-12, cutoff:int 1|16, amount:Decimal).
    Raises ValueError with a user-facing message on bad input.
    """
    try:
        year = int(year)
        month = int(month)
        cutoff = int(cutoff)
    except (TypeError, ValueError):
        raise ValueError('year, month and cutoff must be integers.')
    if not (2000 <= year <= 2100):
        raise ValueError('year is out of range.')
    if not (1 <= month <= 12):
        raise ValueError('month must be 1-12.')
    if cutoff not in (1, 16):
        raise ValueError('cutoff must be 1 or 16.')
    try:
        amount = Decimal(str(amount if amount not in (None, '') else 0)).quantize(Decimal('0.01'))
    except (InvalidOperation, ValueError):
        raise ValueError('amount must be a number.')
    if not amount.is_finite() or amount < 0 or amount > _FUND_MAX_AMOUNT:
        raise ValueError(f'amount must be between 0 and {_FUND_MAX_AMOUNT}.')
    return year, month, cutoff, amount


def _cutoff_label(year, month, cutoff):
    """'15' for the first cutoff, else the real last day of the month (28-31)."""
    if cutoff == 1:
        return '15'
    return str(calendar.monthrange(year, month)[1])


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def fund_payments_list(request):
    """GET /api/fund-payments/?year=2026 — returns all payments for a given year."""
    year = request.query_params.get('year')
    qs = FundPayment.objects.select_related('employee')
    if year:
        try:
            qs = qs.filter(year=int(year))
        except (TypeError, ValueError):
            return Response({'error': 'year must be an integer.'}, status=status.HTTP_400_BAD_REQUEST)
    serializer = FundPaymentSerializer(qs, many=True)
    return Response(serializer.data)

@api_view(['POST'])
@permission_classes([CanManageFunds])
def fund_payment_upsert(request):
    """Create or update a single fund payment record."""
    employee_local_id = request.data.get('employee_local_id')
    employee_id = request.data.get('employee_id')
    try:
        year, month, cutoff, amount = _clean_fund_payment_fields(
            request.data.get('year'),
            request.data.get('month'),
            request.data.get('cutoff'),
            request.data.get('amount', 0),
        )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    emp = None
    if employee_id:
        emp = Employee.objects.filter(id=employee_id).first()
    if not emp and employee_local_id:
        emp = Employee.objects.filter(local_id=str(employee_local_id)).first()

    if not emp:
        return Response({'error': 'Employee not found'}, status=status.HTTP_404_NOT_FOUND)

    obj, _ = FundPayment.objects.update_or_create(
        employee=emp,
        year=year,
        month=month,
        cutoff=cutoff,
        defaults={'amount': amount},
    )

    # Mark sheet as dirty and run a throttled sync (at most once per 60s).
    SheetsSyncState.mark_dirty()
    try:
        sheets_sync.run_sync_if_needed()
    except Exception as exc:
        logger.warning("Inline sheet sync failed (non-fatal): %s", exc)

    # Log to ActivityLog for the affected user
    try:
        from .models import ActivityLog, UserProfile
        profile = UserProfile.objects.filter(employee=emp).select_related('user').first()
        month_names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        m_name = month_names[month - 1]
        c_name = _cutoff_label(year, month, cutoff)
        recorded_by = request.user.username

        # Log for the employee whose funds were changed
        if profile and profile.user:
            desc = f"Payment set to PHP {float(amount):.2f} for {m_name} {c_name} (Edited by {recorded_by})"
            ActivityLog.objects.create(
                user=profile.user,
                action="Fund Payment Updated",
                description=desc
            )
        
        # Log for the admin who performed the change
        ActivityLog.objects.create(
            user=request.user,
            action="Edited Fund Payment",
            description=f"You updated a fund payment for {emp.name} ({m_name} {c_name})."
        )
    except Exception as e:
        logger.error(f"Failed to create ActivityLog in upsert: {e}")

    return Response(FundPaymentSerializer(obj).data, status=status.HTTP_200_OK)


# ── Sync queue — requires auth; action-level checks below ─────────────────────
@api_view(['POST'])
@permission_classes([IsAuthenticated])
def sync_view(request):
    """Receives sync queue items from the frontend. Auth required."""
    action = request.data.get('action')
    payload = request.data.get('payload', {})
    role = getattr(getattr(request.user, 'profile', None), 'role', None)

    # Action-level authorization — mirrors the permission matrix
    WRITE_ACTIONS_EMPLOYEE = {'CREATE_EMPLOYEE', 'UPDATE_EMPLOYEE', 'ARCHIVE_EMPLOYEE', 'RESTORE_EMPLOYEE', 'REPLACE_EMPLOYEE'}
    DELETE_ACTIONS = {'DELETE_EMPLOYEE'}
    DTR_ACTIONS = {'CREATE_BATCH', 'UPDATE_BATCH'}
    FUND_ACTIONS = {'UPSERT_FUND_PAYMENT'}

    from .permissions import has_cap, is_system_admin, CAP_EMPLOYEES, CAP_DTR, CAP_FUNDS
    if action in DELETE_ACTIONS and not is_system_admin(request):
        return Response({'error': 'Only a system admin can delete employees.'}, status=status.HTTP_403_FORBIDDEN)
    if action in WRITE_ACTIONS_EMPLOYEE and not has_cap(request, CAP_EMPLOYEES):
        return Response({'error': 'Insufficient permissions to modify employees.'}, status=status.HTTP_403_FORBIDDEN)
    if action in DTR_ACTIONS and not has_cap(request, CAP_DTR):
        return Response({'error': 'Insufficient permissions to manage DTR.'}, status=status.HTTP_403_FORBIDDEN)
    if action in FUND_ACTIONS and not has_cap(request, CAP_FUNDS):
        return Response({'error': 'Insufficient permissions to edit fund records.'}, status=status.HTTP_403_FORBIDDEN)

    def _queued_employee():
        # Offline edits of an employee that came from the server carry its
        # real primary key as `server_id`. Older queue items only have the
        # browser-side `id`, which is matched against local_id as before.
        server_id = payload.get('server_id')
        if server_id:
            return Employee.objects.filter(pk=server_id)
        return Employee.objects.filter(local_id=str(payload.get('id', '')))

    log = SyncLog(action=action, payload=json.dumps(payload))
    try:
        if action == 'CREATE_EMPLOYEE':
            emp = Employee.objects.create(
                name=payload.get('name', ''),
                duty=payload.get('duty', 'AM'),
                office=payload.get('office') or None,
                start_date=payload.get('start') or None,
                is_active=payload.get('is_active', True),
                local_id=str(payload.get('localId', '')),
            )
        elif action == 'UPDATE_EMPLOYEE':
            update_fields = {
                'duty': payload.get('duty', 'AM'),
                'start_date': payload.get('start') or None,
                'office': payload.get('office') or None,
            }
            queued_name = ' '.join(str(payload.get('name') or '').split()).upper()
            if queued_name:  # never blank out a name from a half-filled queue item
                update_fields['name'] = queued_name
            if 'is_active' in payload:
                update_fields['is_active'] = payload['is_active']
            if 'end_date' in payload:
                update_fields['end_date'] = payload.get('end_date') or None
            _queued_employee().update(**update_fields)
        elif action == 'ARCHIVE_EMPLOYEE':
            emp = _queued_employee().first()
            if emp:
                emp.is_active = False
                emp.end_date = payload.get('end_date') or timezone.localdate()
                emp.save()
                if hasattr(emp, 'user_profile') and emp.user_profile.user:
                    emp.user_profile.user.is_active = False
                    emp.user_profile.user.save()
        elif action == 'RESTORE_EMPLOYEE':
            emp = _queued_employee().first()
            if emp:
                emp.is_active = True
                emp.end_date = None
                emp.save()
                if hasattr(emp, 'user_profile') and emp.user_profile.user:
                    emp.user_profile.user.is_active = True
                    emp.user_profile.user.save()
        elif action == 'REPLACE_EMPLOYEE':
            replaced_id = payload.get('replaced_employee_id', None)
            replaced_local_id = payload.get('replaced_local_id', None)
            perform_employee_swap(payload, replaced_id, replaced_local_id, request.user)
        elif action == 'DELETE_EMPLOYEE':
            # Permanent delete only ever applies to an archived employee.
            _queued_employee().filter(is_active=False).delete()
        elif action == 'UPSERT_FUND_PAYMENT':
            # Offline-queued edits from the Fund Tracker send the server
            # Employee pk as `employee_id`; older clients sent `employeeId`
            # as the local_id.
            emp = None
            if payload.get('employee_id'):
                emp = Employee.objects.filter(id=payload.get('employee_id')).first()
            if not emp and payload.get('employeeId'):
                emp = Employee.objects.filter(local_id=str(payload.get('employeeId'))).first()
            if not emp:
                # Raise so the SyncLog records a failure instead of a silent "success".
                raise ValueError('Employee not found for UPSERT_FUND_PAYMENT.')
            year, month, cutoff, amount = _clean_fund_payment_fields(
                payload.get('year'), payload.get('month'),
                payload.get('cutoff'), payload.get('amount', 0),
            )
            FundPayment.objects.update_or_create(
                employee=emp,
                year=year,
                month=month,
                cutoff=cutoff,
                defaults={'amount': amount},
            )
            SheetsSyncState.mark_dirty()
            # Mirror the direct endpoint: attempt a throttled inline sync so
            # offline-queued fund edits reach Sheets promptly, not just on
            # the next manual "Sync Now" click.
            try:
                sheets_sync.run_sync_if_needed()
            except Exception as exc:
                logger.warning("Inline sheet sync (sync_view) failed (non-fatal): %s", exc)
        elif action == 'CREATE_BATCH':
            batch = DTRBatch(
                label=payload.get('label', ''),
                month=payload.get('month', 1),
                year=payload.get('year', 2024),
                cutoff=payload.get('cutoff', 1),
                local_id=str(payload.get('localId', '')),
            )
            batch.set_employees(payload.get('employees', []))
            batch.save()
        elif action == 'UPDATE_BATCH':
            batch = DTRBatch.objects.filter(local_id=str(payload.get('id', ''))).first()
            if batch:
                batch.label = payload.get('label', batch.label)
                batch.set_employees(payload.get('employees', batch.get_employees()))
                batch.save()
        log.success = True
    except Exception as e:
        log.success = False
        log.payload = json.dumps({'error': str(e), 'original': payload})
    log.save()
    return Response({'status': 'ok', 'action': action})


@api_view(['GET'])
@permission_classes([IsOfficer])
@throttle_classes([DashboardThrottle])
def dashboard_view(request):
    from django.db.models import Count
    cached = cache.get('dashboard_stats')
    if cached is not None:
        return Response(cached)
    last_sync = SyncLog.objects.filter(success=True).order_by('-processed_at').first()
    active = Employee.objects.filter(is_active=True).count()
    archived = Employee.objects.filter(is_active=False).count()
    result = {
        'total_employees': active + archived,
        'active_employees': active,
        'archived_employees': archived,
        'total_batches': DTRBatch.objects.count(),
        'last_sync': last_sync.processed_at.strftime('%Y-%m-%d %H:%M') if last_sync else None,
    }
    cache.set('dashboard_stats', result, timeout=60)  # 60-second cache
    return Response(result)


# ── GET /api/dashboard/analytics/ ─────────────────────────────────────────────
def _dashboard_analytics_data():
    """Everything the officer dashboard charts need, in one cached payload."""
    from collections import defaultdict
    from django.db.models import Sum
    from .models import SystemSettings, EmployeeTardinessRecord

    cfg = SystemSettings.load()
    thr = {'AM': cfg.late_threshold_am, 'PM': cfg.late_threshold_pm}
    now = timezone.localtime(timezone.now())
    today = now.date()
    year, month, cutoff = _cutoff_for_date(today)
    cut_start = today.replace(day=1 if cutoff == 1 else 16)
    if cutoff == 1:
        prev_start = (cut_start - timedelta(days=1)).replace(day=16)
    else:
        prev_start = cut_start.replace(day=1)
    window_start = min(prev_start, today - timedelta(days=13))

    active = list(Employee.objects.filter(is_active=True).values('id', 'name', 'duty', 'office'))
    active_ids = {e['id'] for e in active}
    emp_by_id = {e['id']: e for e in active}

    tz = timezone.get_current_timezone()
    start_dt = timezone.make_aware(timezone.datetime.combine(window_start, timezone.datetime.min.time()), tz)
    recs = AttendanceRecord.objects.filter(timestamp__gte=start_dt, employee_id__isnull=False) \
        .values('employee_id', 'scan_type', 'timestamp').order_by('timestamp')

    # First arrival per (employee, day, session) and paired departures for hours.
    arrivals = {}
    departures = {}
    for r in recs:
        ts = timezone.localtime(r['timestamp'])
        session = r['scan_type'][:2]
        key = (r['employee_id'], ts.date(), session)
        if r['scan_type'].endswith('ARRIVAL'):
            arrivals.setdefault(key, ts)
        else:
            departures[key] = ts

    def is_late(ts, session):
        return _minutes_late(ts, session, thr) > 0

    # Present = arrived for their own duty session that day.
    present_days = {}  # (emp, date) -> 'on_time' | 'late'
    wrong_shift = set()
    for (eid, d, session), ts in arrivals.items():
        emp = emp_by_id.get(eid)
        if not emp:
            continue
        if session == (emp['duty'] or 'AM'):
            present_days[(eid, d)] = 'late' if is_late(ts, session) else 'on_time'
        else:
            wrong_shift.add((eid, d))

    # Today, split by duty.
    by_duty = {}
    for duty in ('AM', 'PM'):
        members = [e for e in active if (e['duty'] or 'AM') == duty]
        on_time = sum(1 for e in members if present_days.get((e['id'], today)) == 'on_time')
        late = sum(1 for e in members if present_days.get((e['id'], today)) == 'late')
        wrong = sum(1 for e in members if (e['id'], today) in wrong_shift and (e['id'], today) not in present_days)
        by_duty[duty] = {
            'total': len(members), 'on_time': on_time, 'late': late, 'wrong_shift': wrong,
            'not_in': max(len(members) - on_time - late - wrong, 0),
        }

    # Operating days = days on which anyone scanned in at all (skips weekends,
    # holidays and breaks without having to know the school calendar).
    operating_days = sorted({d for (_, d) in present_days.keys()} | {d for (_, d) in wrong_shift})

    trend = []
    for i in range(13, -1, -1):
        d = today - timedelta(days=i)
        on_time = sum(1 for (eid, dd), v in present_days.items() if dd == d and v == 'on_time')
        late = sum(1 for (eid, dd), v in present_days.items() if dd == d and v == 'late')
        trend.append({'date': d.isoformat(), 'on_time': on_time, 'late': late,
                      'absent': (len(active) - on_time - late) if d in operating_days else 0,
                      'operating': d in operating_days})

    # Arrival-time distribution this cutoff, 15-minute bins, by duty.
    bins = defaultdict(lambda: {'AM': 0, 'PM': 0})
    for (eid, d, session), ts in arrivals.items():
        if d < cut_start or eid not in emp_by_id:
            continue
        m = (ts.hour * 60 + ts.minute) // 15 * 15
        bins[m][session] += 1
    arrival_bins = [{'minute': m, 'label': f"{m // 60:02d}:{m % 60:02d}", **bins[m]} for m in sorted(bins)]

    # Office attendance rate this cutoff.
    cut_days = [d for d in operating_days if d >= cut_start]
    offices = defaultdict(lambda: {'headcount': 0, 'present': 0, 'late': 0})
    for e in active:
        o = offices[e['office'] or 'Unassigned']
        o['headcount'] += 1
        for d in cut_days:
            v = present_days.get((e['id'], d))
            if v:
                o['present'] += 1
                if v == 'late':
                    o['late'] += 1
    office_rows = []
    for name, o in offices.items():
        expected = o['headcount'] * len(cut_days)
        office_rows.append({'office': name, 'headcount': o['headcount'], 'present': o['present'],
                            'late': o['late'], 'expected': expected,
                            'rate': round(o['present'] / expected * 100, 1) if expected else None})
    office_rows.sort(key=lambda r: (-(r['rate'] or -1), r['office']))

    # Hours rendered: this cutoff vs the one before.
    def hours_between(a, b):
        total = 0.0
        for key, arr in arrivals.items():
            if not (a <= key[1] < b):
                continue
            dep = departures.get(key)
            if dep and dep > arr:
                total += (dep - arr).total_seconds()
        return round(total / 3600, 1)
    hours_now = hours_between(cut_start, today + timedelta(days=1))
    hours_prev = hours_between(prev_start, cut_start)
    # Same number of elapsed days in the previous cutoff, for a fair comparison.
    elapsed = (today - cut_start).days + 1
    hours_prev_same = hours_between(prev_start, min(prev_start + timedelta(days=elapsed), cut_start))

    # Punctuality this cutoff.
    cut_present = [v for (eid, d), v in present_days.items() if d >= cut_start]
    punct = {'on_time': cut_present.count('on_time'), 'late': cut_present.count('late')}

    # Most late this cutoff.
    late_rows = EmployeeTardinessRecord.objects.filter(
        year=year, month=month, cutoff=cutoff, late_count__gt=0, employee__is_active=True,
    ).select_related('employee').order_by('-late_count', '-minutes_late_total')[:6]
    late_leaders = [{'id': r.employee_id, 'name': r.employee.name, 'duty': r.employee.duty,
                     'late_count': r.late_count, 'minutes': r.minutes_late_total} for r in late_rows]

    # Fund collections, last 6 months, and who has paid this cutoff.
    months = []
    y, m = today.year, today.month
    for _ in range(6):
        months.append((y, m))
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    months.reverse()
    sums = {(r['year'], r['month']): float(r['total'] or 0) for r in FundPayment.objects.filter(
        year__in={y for y, _ in months}).values('year', 'month').annotate(total=Sum('amount'))}
    fund_months = [{'year': y, 'month': m, 'label': calendar.month_abbr[m], 'collected': sums.get((y, m), 0.0)}
                   for y, m in months]
    fp_cutoff = 1 if cutoff == 1 else 16
    paid_now = FundPayment.objects.filter(year=year, month=month, cutoff=fp_cutoff, amount__gt=0,
                                          employee_id__in=active_ids).count()

    return {
        'generated_at': now.isoformat(),
        'today': today.isoformat(),
        'cutoff': {'year': year, 'month': month, 'cutoff': cutoff, 'start': cut_start.isoformat(),
                   'operating_days': len(cut_days)},
        'active_total': len(active),
        'by_duty': by_duty,
        'trend': trend,
        'arrival_bins': arrival_bins,
        'thresholds': {k: v.strftime('%H:%M') if v else None for k, v in thr.items()},
        'offices': office_rows,
        'punctuality': punct,
        'hours': {'current': hours_now, 'previous': hours_prev, 'previous_same_point': hours_prev_same},
        'late_leaders': late_leaders,
        'funds': {'months': fund_months, 'paid_this_cutoff': paid_now, 'active_total': len(active)},
    }


@api_view(['GET'])
@permission_classes([IsOfficer])
@throttle_classes([DashboardThrottle])
def dashboard_analytics(request):
    data = cache.get('dashboard_analytics')
    if data is None:
        data = _dashboard_analytics_data()
        cache.set('dashboard_analytics', data, timeout=60)
    return Response(data)


@api_view(['GET'])
@permission_classes([AllowAny])
def health_check(request):
    """
    GET /api/health/
    Lightweight uptime probe — no auth required, zero DB queries.
    Safe to ping from UptimeRobot or any external monitor every 5 minutes
    without side effects (does NOT stamp last_seen or touch any user data).
    """
    return Response({'status': 'ok'})



@api_view(['POST'])
@permission_classes([CanManageFunds])
def sheets_sync_now(request):
    """
    POST /api/sheets-sync-now/
    Manually triggers a full, unconditional sync to Google Sheets.
    Called by the "Sync Now" button in the Fund Tracker UI.
    """
    result = sheets_sync.run_sync_now()
    state = SheetsSyncState.get()
    return Response({
        'synced': result.get('synced', False),
        'spreadsheet_id': result.get('spreadsheet_id'),
        'last_synced_at': state.last_synced_at.isoformat() if state.last_synced_at else None,
        'error': result.get('error'),
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def sheets_sync_status(request):
    """
    GET /api/sheets-sync-status/
    Returns current sync state for display in the Fund Tracker UI.
    """
    state = SheetsSyncState.get()
    return Response({
        'is_dirty': state.is_dirty,
        'spreadsheet_id': state.spreadsheet_id,
        'last_synced_at': state.last_synced_at.isoformat() if state.last_synced_at else None,
        'dirty_since': state.dirty_since.isoformat() if state.dirty_since else None,
    })


ALLOWED_MIME_TYPES = {
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
}
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB -- scanned multi-page PDFs can exceed 15 MB, modern phone photos can be several MB. Do not increase further without explicit reason due to memory pressure on free tiers.


@api_view(['POST'])
@permission_classes([CanAccessAttachment])
def attachment_upload(request):
    """
    POST /api/attachments/upload/
    multipart/form-data with fields: file, employee_id (optional), dtr_batch_id (optional), fund_payment_id (optional)
    """
    f = request.FILES.get('file')
    if not f:
        return Response({'error': 'No file provided.'}, status=status.HTTP_400_BAD_REQUEST)
    if f.content_type not in ALLOWED_MIME_TYPES:
        return Response({'error': f'Unsupported file type: {f.content_type}'}, status=status.HTTP_400_BAD_REQUEST)
    if f.size > MAX_UPLOAD_BYTES:
        return Response({'error': 'File too large.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        supabase_file_path = supabase_client.upload_file(f.read(), f.name)
    except Exception as e:
        logger.error("Supabase upload failed: %s", e)
        return Response({'error': 'Upload to storage failed. Please try again.'}, status=status.HTTP_502_BAD_GATEWAY)

    attachment = Attachment.objects.create(
        supabase_file_path=supabase_file_path,
        original_filename=f.name,
        mime_type=f.content_type,
        uploaded_by=request.user,
        employee_id=request.data.get('employee_id') or None,
        dtr_batch_id=request.data.get('dtr_batch_id') or None,
        fund_payment_id=request.data.get('fund_payment_id') or None,
    )
    return Response(AttachmentSerializer(attachment).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([CanAccessAttachment])
def attachment_download(request, attachment_id):
    """
    GET /api/attachments/<id>/download/
    Proxies the file from Drive. Does NOT expose the raw Drive file/link to the client.
    """
    attachment = get_object_or_404(Attachment, id=attachment_id)
    # Perform object-level permission check for GET requests
    if not CanAccessAttachment().has_object_permission(request, attachment_download, attachment):
        return Response({'error': 'You do not have permission to view this attachment.'}, status=status.HTTP_403_FORBIDDEN)

    # Legacy Google Drive fallback
    if attachment.drive_file_id and not attachment.supabase_file_path:
        try:
            content, mime_type = drive_client.download_file(attachment.drive_file_id)
        except HttpError as e:
            logger.error("Drive download failed for attachment %s: %s", attachment_id, e)
            return Response({'error': 'File could not be retrieved.'}, status=status.HTTP_502_BAD_GATEWAY)

        response = HttpResponse(content, content_type=mime_type)
        response['Content-Disposition'] = f'inline; filename="{attachment.original_filename}"'
        return response

    # Supabase signed URL redirect
    try:
        url = supabase_client.get_signed_url(attachment.supabase_file_path, expires_in=600)
    except Exception as e:
        logger.error("Supabase download failed for attachment %s: %s", attachment_id, e)
        return Response({'error': 'File could not be retrieved.'}, status=status.HTTP_502_BAD_GATEWAY)

    return HttpResponseRedirect(url)


from decimal import Decimal
from django.db.models import Sum
from rest_framework import mixins
from rest_framework.exceptions import ValidationError

def _current_total_budget_breakdown():
    contributions = FundPayment.objects.aggregate(total=Sum('amount'))['total'] or Decimal('0')
    deposits = TreasuryTransaction.objects.filter(
        transaction_type=TreasuryTransaction.TransactionType.DEPOSIT
    ).aggregate(total=Sum('amount'))['total'] or Decimal('0')
    withdrawals = TreasuryTransaction.objects.filter(
        transaction_type=TreasuryTransaction.TransactionType.WITHDRAWAL
    ).aggregate(total=Sum('amount'))['total'] or Decimal('0')
    fund_edit_adds = TreasuryTransaction.objects.filter(
        transaction_type=TreasuryTransaction.TransactionType.FUND_EDIT_ADD
    ).aggregate(total=Sum('amount'))['total'] or Decimal('0')
    fund_edit_subs = TreasuryTransaction.objects.filter(
        transaction_type=TreasuryTransaction.TransactionType.FUND_EDIT_SUB
    ).aggregate(total=Sum('amount'))['total'] or Decimal('0')

    # FUND_EDIT_ADD / FUND_EDIT_SUB rows are an audit log of edits that were
    # ALREADY applied to FundPayment (each cell edit upserts a FundPayment row,
    # so `contributions` already reflects it). Adding them here again counted
    # every fund edit twice (the "adding too much" / phantom balance bug).
    # They are still returned below for display only.
    total = contributions + deposits - withdrawals
    from .treasury_ledger import opening_balance
    opening = opening_balance(TreasuryTransaction)
    return {
        'total_budget': str(total),
        # Balance before the oldest Fund Log row (SA collections already in
        # the fund then). Shown as the starting card at the end of the logs.
        'opening_balance': str(opening if opening is not None else contributions),
        'sa_contributions': str(contributions),
        'deposits': str(deposits),
        'withdrawals': str(withdrawals),
        'adjustments_add': str(fund_edit_adds),
        'adjustments_sub': str(fund_edit_subs)
    }

def _current_total_budget():
    return Decimal(_current_total_budget_breakdown()['total_budget'])


@api_view(['GET'])
@permission_classes([IsAuthenticated])
@throttle_classes([TreasurySummaryThrottle])
def treasury_summary(request):
    """GET /api/treasury/summary/ — readable by all authenticated users."""
    return Response(_current_total_budget_breakdown())


class TreasuryTransactionViewSet(mixins.ListModelMixin,
                                  mixins.RetrieveModelMixin,
                                  mixins.CreateModelMixin,
                                  mixins.DestroyModelMixin,
                                  viewsets.GenericViewSet):
    """
    List/retrieve open to everyone authenticated (the public-to-org ledger view).
    Create/Destroy restricted to CanManageFunds.
    """
    queryset = TreasuryTransaction.objects.all()
    serializer_class = TreasuryTransactionSerializer
    throttle_scope = 'treasury_transaction'

    def get_throttles(self):
        # Only apply the scoped throttle on write actions; reads are unthrottled.
        if self.action in ['create', 'destroy']:
            from rest_framework.throttling import ScopedRateThrottle
            return [ScopedRateThrottle()]
        return []

    def get_permissions(self):
        if self.action in ['create', 'destroy']:
            return [CanManageFunds()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        profile = getattr(user, 'profile', None)
        emp = getattr(profile, 'employee', None)
        recorded_by_name = (emp.name if emp else None) or user.username
        recorded_by_role = getattr(profile, 'role', 'Member')

        transaction_type = serializer.validated_data['transaction_type']
        amount = serializer.validated_data['amount']

        current_total = _current_total_budget()
        
        if transaction_type == TreasuryTransaction.TransactionType.WITHDRAWAL:
            if amount > current_total:
                raise ValidationError({'amount': f'Insufficient funds. Current budget is ₱{current_total}.'})
            new_balance = current_total - amount
        elif transaction_type == TreasuryTransaction.TransactionType.DEPOSIT:
            new_balance = current_total + amount
        elif transaction_type in (TreasuryTransaction.TransactionType.FUND_EDIT_ADD,
                                  TreasuryTransaction.TransactionType.FUND_EDIT_SUB):
            # The FundPayment upserts for this edit session were already saved,
            # so current_total is already the post-edit balance. Applying the
            # amount again would double count it.
            new_balance = current_total
        else:
            new_balance = current_total

        tx = serializer.save(
            recorded_by=user,
            recorded_by_name=recorded_by_name,
            recorded_by_role=recorded_by_role,
            running_balance=new_balance,
        )

        # Log activity for affected employees if employee_changes are provided
        employee_changes = self.request.data.get('employee_changes', [])
        if employee_changes:
            from .models import ActivityLog, UserProfile
            for change in employee_changes:
                emp_id = change.get('emp_id')
                diff = change.get('diff', 0)
                month_name = change.get('month_name', '')
                cutoff = change.get('cutoff', '')
                
                if not emp_id or diff == 0:
                    continue
                    
                # Find the user associated with this employee
                profile = UserProfile.objects.filter(employee_id=emp_id).select_related('user').first()
                if profile and profile.user:
                    sign = '+' if diff > 0 else '-'
                    action = f"Fund Edit {'Addition' if diff > 0 else 'Subtraction'}"
                    desc = f"{sign}PHP {abs(diff):.2f} for {month_name} {cutoff} (Edited by {recorded_by_name})"
                    ActivityLog.objects.create(
                        user=profile.user,
                        action=action,
                        description=desc
                    )
            
            # Log for the admin performing the batch change
            ActivityLog.objects.create(
                user=user,
                action="Fund Batch Edit",
                description=f"You applied a batch fund edit affecting {len(employee_changes)} employees."
            )

@api_view(['POST'])
@permission_classes([IsSuperAdmin])
def admin_clean_treasury(request):
    """
    Emergency cleanup endpoint to remove phantom FUND_EDIT transactions and 
    recalculate running balances. Only callable by SuperAdmin.
    """
    try:
        from django.db import transaction
        from django.db.models import Sum
        from decimal import Decimal
        with transaction.atomic():
            wipe_all = request.data.get('wipe_all', False)
            
            if wipe_all:
                fe_qs = TreasuryTransaction.objects.all()
            else:
                # 1. Delete all FUND_EDIT transactions
                fe_qs = TreasuryTransaction.objects.filter(
                    transaction_type__in=[
                        TreasuryTransaction.TransactionType.FUND_EDIT_ADD, 
                        TreasuryTransaction.TransactionType.FUND_EDIT_SUB
                    ]
                )
            deleted_count, _ = fe_qs.delete()

            # 2. Recalculate remaining running balances so the history chains
            from .treasury_ledger import recalculate_running_balances
            updated, _total, _opening, running = recalculate_running_balances(TreasuryTransaction, FundPayment)

            return Response({
                'message': 'Treasury cleaned successfully.',
                'deleted_fund_edits': deleted_count,
                'recalculated_balances': updated,
                'final_balance': str(running)
            })
    except Exception as e:
        return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


# ══════════════════════════════════════════════════════════════════════════════
# ── ATTENDANCE SYSTEM ────────────────────────────────────────────────────────
# ══════════════════════════════════════════════════════════════════════════════

# Offline scanning limits. Offline scans carry the device's (clock-corrected)
# scan time; reject anything implausibly old or in the future.
OFFLINE_SCAN_MAX_AGE = timedelta(days=7)
OFFLINE_SCAN_MAX_FUTURE_SKEW = timedelta(minutes=5)


def _officer_snapshot(user):
    """Capture the officer's name and role at the time of the action.
    Same snapshot-at-creation pattern as TreasuryTransaction.recorded_by_name/role.
    """
    profile = getattr(user, 'profile', None)
    emp = getattr(profile, 'employee', None) if profile else None
    name = (emp.name if emp else None) or user.username
    role = getattr(profile, 'role', 'Unknown') if profile else 'Unknown'
    return name, role


def _log_anomaly(employee, user, reason):
    """Create an AttendanceAnomaly record."""
    name, _ = _officer_snapshot(user)
    return AttendanceAnomaly.objects.create(
        employee=employee,
        attempted_by=user,
        attempted_by_name=name,
        reason=reason,
        timestamp=timezone.now(),
    )


# ── Tardiness detection helpers ───────────────────────────────────────────────
# LATE_THRESHOLDS removed — thresholds are now read from SystemSettings via
# get_cached_settings() (60s TTL process-level cache) so they can be changed
# in System Settings without a redeploy.


def _cutoff_for_date(d):
    """Returns (year, month, cutoff) — cutoff 1 = days 1-15, cutoff 2 = 16-end."""
    return d.year, d.month, (1 if d.day <= 15 else 2)


def _late_thresholds():
    from .system_settings_views import get_cached_settings
    cfg = get_cached_settings()
    return {'AM': cfg.late_threshold_am, 'PM': cfg.late_threshold_pm}


def _minutes_late(local_ts, session, thresholds=None):
    """Whole minutes past the session's late time, or 0 when on time.
    Judged to the minute, like the DTR: 8:00:59 is 8:00 (on time), 8:01 is late."""
    thr = (thresholds or _late_thresholds()).get(session)
    if not thr:
        return 0
    arrived = local_ts.hour * 60 + local_ts.minute
    limit = thr.hour * 60 + thr.minute
    return max(arrived - limit, 0)


def _arrival_session(employee, local_ts, thresholds=None):
    """AM or PM for a scan-in. Follows the employee's duty, and only treats the
    scan as the other session when it is clearly outside their own window:
      - AM duty: AM unless they arrive at/after the PM late time (default 1:00 PM)
      - PM duty: PM unless they arrive more than 3 hours before the PM late time
    (The old rule used noon for everyone, so an AM SA arriving at 12:15 was
    filed as a PM "wrong shift" and never counted late.)"""
    thr = thresholds or _late_thresholds()
    pm_thr = thr.get('PM')
    pm_limit = (pm_thr.hour * 60 + pm_thr.minute) if pm_thr else 13 * 60
    minutes = local_ts.hour * 60 + local_ts.minute
    if (employee.duty or 'AM') == 'PM':
        return 'AM' if minutes < pm_limit - 180 else 'PM'
    return 'PM' if minutes >= pm_limit else 'AM'


def _recount_tardiness(employee, day):
    """Rebuild the late counter for the cutoff containing `day` from the actual
    scans, instead of adding and subtracting. Counts the first arrival of each
    day that matches the employee's duty and is past the late time."""
    import calendar as _cal
    if employee is None:
        return
    year, month, cutoff = _cutoff_for_date(day)
    first_day = 1 if cutoff == 1 else 16
    last_day = 15 if cutoff == 1 else _cal.monthrange(year, month)[1]
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(timezone.datetime(year, month, first_day), tz)
    end = timezone.make_aware(timezone.datetime(year, month, last_day), tz) + timedelta(days=1)
    session = employee.duty or 'AM'
    thresholds = _late_thresholds()
    seen, count, minutes = set(), 0, 0
    for ts in AttendanceRecord.objects.filter(
        employee=employee, scan_type=f'{session}_ARRIVAL', timestamp__gte=start, timestamp__lt=end,
    ).order_by('timestamp').values_list('timestamp', flat=True):
        local = timezone.localtime(ts)
        if local.date() in seen:
            continue
        seen.add(local.date())
        late = _minutes_late(local, session, thresholds)
        if late > 0:
            count += 1
            minutes += late
    EmployeeTardinessRecord.objects.update_or_create(
        employee=employee, year=year, month=month, cutoff=cutoff,
        defaults={'late_count': count, 'minutes_late_total': minutes},
    )


def _check_arrival_anomalies(employee, scan_type, record_timestamp, user):
    """
    Shared helper called by both attendance_scan and attendance_manual.
    Runs on any *_ARRIVAL record; creates AttendanceAnomaly rows and
    increments EmployeeTardinessRecord when the employee is late.

    Wrong-shift and lateness are independent:
      - WRONG_SHIFT is informational only and never touches late_count.
      - Only correctly-shifted but late arrivals increment the counter.
    """
    if scan_type not in ('AM_ARRIVAL', 'PM_ARRIVAL'):
        return

    local_ts = timezone.localtime(record_timestamp)
    is_am_scan = (scan_type == 'AM_ARRIVAL')
    duty_mismatch = (
        (employee.duty == 'AM' and not is_am_scan) or
        (employee.duty == 'PM' and is_am_scan)
    )

    if duty_mismatch:
        _log_anomaly(
            employee, user,
            f"WRONG_SHIFT: {employee.duty} duty employee scanned {scan_type}"
        )
        _recount_tardiness(employee, local_ts.date())
        return  # wrong-shift never counts toward tardiness

    minutes_late = _minutes_late(local_ts, 'AM' if is_am_scan else 'PM')
    if minutes_late > 0:
        _log_anomaly(employee, user, f"LATE_ARRIVAL: {minutes_late} min late")
    _recount_tardiness(employee, local_ts.date())


@api_view(['POST'])
@permission_classes([CanScanAttendance])
def attendance_scan(request):
    """
    POST /api/attendance/scan/
    Body: { qr_payload: "...", intent: "IN" | "OUT", location: "..." (optional) }

    State machine:
    - Verifies HMAC signature and card_version
    - Self-scan prevention
    - Finds the last unmatched arrival (if any) rather than assuming today_records[0]
      is the only arrival — supports AM + PM pairs (up to 4 records/day)
    - IN is blocked if there's already an open (unmatched) arrival, or 4 records exist
    - OUT is blocked if there's no open arrival, or the 4-hour minimum since that
      arrival hasn't elapsed yet
    """
    from .qr_utils import verify_qr_payload
    import json as _json

    qr_payload = request.data.get('qr_payload', '')
    intent = (request.data.get('intent') or '').upper()
    location = request.data.get('location', '')
    client_scan_id = (str(request.data.get('client_scan_id') or '').strip()[:64]) or None
    scanned_at_raw = request.data.get('scanned_at')

    if intent not in ('IN', 'OUT'):
        return Response({'error': 'Intent must be "IN" or "OUT".'}, status=status.HTTP_400_BAD_REQUEST)

    # ── Idempotency: a retried / re-synced scan returns the original record ──
    if client_scan_id:
        existing = AttendanceRecord.objects.filter(client_scan_id=client_scan_id).first()
        if existing:
            return Response({
                'record': AttendanceRecordSerializer(existing).data,
                'anomaly': None,
                'blocked': False,
                'duplicate': True,
            }, status=status.HTTP_200_OK)

    # ── Offline scans carry the device time of the scan ──────────────────────
    is_offline_scan = bool(scanned_at_raw)
    scan_time_utc = timezone.now()
    if is_offline_scan:
        from django.utils.dateparse import parse_datetime
        parsed = parse_datetime(str(scanned_at_raw))
        if parsed is None:
            return Response({'error': 'scanned_at must be an ISO-8601 datetime.'}, status=status.HTTP_400_BAD_REQUEST)
        if timezone.is_naive(parsed):
            parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
        now_check = timezone.now()
        if parsed > now_check + OFFLINE_SCAN_MAX_FUTURE_SKEW:
            return Response({'error': 'Offline scan time is in the future — check the scanner device clock.', 'blocked': True},
                            status=status.HTTP_400_BAD_REQUEST)
        if parsed < now_check - OFFLINE_SCAN_MAX_AGE:
            return Response({'error': f'Offline scan is older than {OFFLINE_SCAN_MAX_AGE.days} days and cannot be synced. Use Manual Entry.', 'blocked': True},
                            status=status.HTTP_400_BAD_REQUEST)
        # Small positive skew is clamped to "now" so it can't land in the future.
        scan_time_utc = min(parsed, now_check)

    try:
        raw = _json.loads(qr_payload)
        raw_eid = raw.get('eid')
    except (ValueError, TypeError, AttributeError):
        _log_anomaly(None, request.user, "QR decode failed — invalid JSON")
        return Response({'error': 'Invalid QR code format.', 'anomaly': True}, status=status.HTTP_400_BAD_REQUEST)

    employee = Employee.objects.filter(id=raw_eid).first()
    if not employee:
        _log_anomaly(None, request.user, f"QR references non-existent employee ID {raw_eid}")
        return Response({'error': 'Employee not found.', 'anomaly': True}, status=status.HTTP_404_NOT_FOUND)

    eid, error = verify_qr_payload(qr_payload, employee.card_version)
    if error:
        reason_map = {
            'QR signature invalid': 'Signature invalid',
            'revoked': 'Card revoked',
            'expired': 'QR expired',
        }
        short_reason = next((v for k, v in reason_map.items() if k.lower() in error.lower()), error)
        _log_anomaly(employee, request.user, short_reason)
        return Response({'error': error, 'anomaly': True}, status=status.HTTP_400_BAD_REQUEST)

    officer_emp_id = getattr(getattr(request.user, 'profile', None), 'employee_id', None)
    if officer_emp_id is not None and officer_emp_id == employee.id:
        _log_anomaly(employee, request.user, "Self-scan blocked")
        return Response(
            {'error': 'You cannot scan your own ID.', 'anomaly': True},
            status=status.HTTP_403_FORBIDDEN
        )

    # ── State machine ──────────────────────────────────────────────────────
    # For online scans scan_time_utc is the server clock (unchanged behaviour).
    # For offline scans it is the time the scan actually happened, so every
    # rule below (AM/PM, 4-hour minimum, lateness) is judged at that moment.
    now_utc = scan_time_utc
    now_local = timezone.localtime(now_utc)
    today_start = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timezone.timedelta(days=1)
    day_qs = AttendanceRecord.objects.filter(
        employee=employee,
        timestamp__gte=today_start,
        timestamp__lt=today_end,
    )
    if is_offline_scan:
        # Conflict guard: if the server already has scans for this employee
        # LATER on the same day, inserting an earlier scan would rewrite the
        # day's sequence. Reject it for a human to resolve via Manual Entry.
        later = day_qs.filter(timestamp__gt=now_utc).order_by('timestamp').first()
        if later:
            reason = (
                f"Offline scan conflict — {intent} at {now_local.strftime('%H:%M')} "
                f"is earlier than an existing {later.scan_type} at "
                f"{timezone.localtime(later.timestamp).strftime('%H:%M')}"
            )
            _log_anomaly(employee, request.user, reason)
            return Response({'error': reason, 'anomaly': True, 'blocked': True, 'conflict': True},
                            status=status.HTTP_409_CONFLICT)
        day_qs = day_qs.filter(timestamp__lte=now_utc)
    today_records = list(day_qs.order_by('timestamp'))
    record_count = len(today_records)

    last = today_records[-1] if today_records else None
    open_arrival = last if last and last.scan_type in ('AM_ARRIVAL', 'PM_ARRIVAL') else None

    MIN_DURATION = timedelta(hours=4)

    scan_type = None
    anomaly_reason = None
    is_blocked = False

    if intent == 'IN':
        if record_count >= 4:
            anomaly_reason = "Fifth+ scan attempt today"
            is_blocked = True
        elif open_arrival:
            anomaly_reason = "Logged IN again without logging OUT"
            is_blocked = True
        else:
            has_am = any(r.scan_type == 'AM_ARRIVAL' for r in today_records)
            has_pm = any(r.scan_type == 'PM_ARRIVAL' for r in today_records)
            hour = now_local.hour
            
            if not has_am and not has_pm:
                if _arrival_session(employee, now_local) == 'PM':
                    scan_type = 'PM_ARRIVAL'
                    if hour >= 20:
                        anomaly_reason = f"Outside standard hours for PM — {now_local.strftime('%H:%M')}"
                else:
                    scan_type = 'AM_ARRIVAL'
                    if hour < 7:
                        anomaly_reason = f"Outside standard hours — {now_local.strftime('%H:%M')}"
            else:
                anomaly_reason = "Already logged IN today"
                is_blocked = True

    elif intent == 'OUT':
        if not open_arrival:
            anomaly_reason = "Logged OUT without logging IN"
            is_blocked = True
        else:
            elapsed = now_utc - open_arrival.timestamp
            if elapsed < MIN_DURATION:
                remaining = MIN_DURATION - elapsed
                mins = int(remaining.total_seconds() // 60)
                anomaly_reason = f"4-hour minimum not met — {mins // 60}h {mins % 60}m remaining"
                is_blocked = True
            else:
                # ── Time-Majority Reclassification ─────────────────────────────────
                # Determine whether the session belongs to AM or PM by counting how
                # many minutes fall before vs. at-or-after local noon.  This fixes
                # the case where a PM-duty employee clocks in slightly before noon
                # (e.g. 11:57) but works mostly in the PM window.
                noon_local = now_local.replace(hour=12, minute=0, second=0, microsecond=0)
                in_local   = timezone.localtime(open_arrival.timestamp)
                out_local  = now_local  # already localised above

                # Clamp the session to [in_local, out_local]
                am_end   = min(out_local, noon_local)
                pm_start = max(in_local,  noon_local)

                am_minutes = max(0, (am_end  - in_local ).total_seconds() / 60)
                pm_minutes = max(0, (out_local - pm_start).total_seconds() / 60)

                # Majority rule; original IN-time classification breaks ties
                original_is_am = (open_arrival.scan_type == 'AM_ARRIVAL')
                correct_is_am  = (am_minutes > pm_minutes) if am_minutes != pm_minutes else original_is_am

                # Did the classification change?
                needs_reclassify = (correct_is_am != original_is_am)

                correct_arrival_type   = 'AM_ARRIVAL'   if correct_is_am else 'PM_ARRIVAL'
                correct_departure_type = 'AM_DEPARTURE' if correct_is_am else 'PM_DEPARTURE'
                scan_type = correct_departure_type

                if needs_reclassify:
                    with transaction.atomic():
                        from django.db.models import Q as _Q
                        # Lock the arrival row to prevent concurrent double-tap races
                        locked_arrival = (
                            AttendanceRecord.objects
                            .select_for_update()
                            .get(id=open_arrival.id)
                        )

                        # Late counts are recounted from the records below
                        # (_check_arrival_anomalies -> _recount_tardiness).
                        old_ts = timezone.localtime(locked_arrival.timestamp)

                        # ── Delete stale WRONG_SHIFT / LATE_ARRIVAL anomalies ───────
                        arr_day_start = old_ts.replace(hour=0, minute=0, second=0, microsecond=0)
                        arr_day_end   = arr_day_start + timezone.timedelta(days=1)
                        AttendanceAnomaly.objects.filter(
                            employee=employee,
                            timestamp__gte=arr_day_start,
                            timestamp__lt=arr_day_end,
                        ).filter(
                            _Q(reason__startswith='WRONG_SHIFT') |
                            _Q(reason__startswith='LATE_ARRIVAL')
                        ).delete()

                        # ── Reclassify the arrival record in-place ──────────────────
                        locked_arrival.scan_type = correct_arrival_type
                        locked_arrival.save(update_fields=['scan_type'])

                        # ── Re-evaluate lateness under the corrected type ───────────
                        _check_arrival_anomalies(
                            employee, correct_arrival_type,
                            locked_arrival.timestamp, request.user
                        )

    if is_blocked:
        if is_offline_scan:
            anomaly_reason = f"{anomaly_reason} (offline scan at {now_local.strftime('%H:%M')})"
        _log_anomaly(employee, request.user, anomaly_reason)
        return Response(
            {'error': anomaly_reason, 'anomaly': True, 'blocked': True},
            status=status.HTTP_409_CONFLICT
        )

    officer_name, officer_role = _officer_snapshot(request.user)
    try:
        record = AttendanceRecord.objects.create(
            employee=employee,
            scan_type=scan_type,
            timestamp=now_utc,
            scanned_by=request.user,
            scanned_by_name=officer_name,
            scanned_by_role=officer_role,
            source='SCAN',
            location=location,
            client_scan_id=client_scan_id,
            offline_scanned=is_offline_scan,
        )
    except IntegrityError:
        # Two copies of the same client_scan_id raced; return the winner.
        existing = AttendanceRecord.objects.filter(client_scan_id=client_scan_id).first()
        if existing:
            return Response({'record': AttendanceRecordSerializer(existing).data, 'anomaly': None,
                             'blocked': False, 'duplicate': True}, status=status.HTTP_200_OK)
        raise

    # Late / wrong-shift detection (arrival scans only — departure never triggers this)
    if scan_type in ('AM_ARRIVAL', 'PM_ARRIVAL'):
        _check_arrival_anomalies(employee, scan_type, now_utc, request.user)

    # If out-of-hours, also flag an anomaly (but the record was created)
    anomaly_obj = None
    if anomaly_reason:
        anomaly_obj = _log_anomaly(employee, request.user, anomaly_reason)

    cache.delete('dashboard_stats')
    return Response({
        'record': AttendanceRecordSerializer(record).data,
        'anomaly': AttendanceAnomalySerializer(anomaly_obj).data if anomaly_obj else None,
        'blocked': False,
    }, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([CanScanAttendance])
def attendance_scanner_cache(request):
    """
    GET /api/attendance/scanner-cache/
    Snapshot the scanner device stores locally so it can keep scanning while
    offline: the employee roster (incl. card_version, to reject revoked cards
    offline) and today's attendance records (to know who is logged in/out).
    Read-only; officers only (same permission as scanning).
    """
    now = timezone.localtime(timezone.now())
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timezone.timedelta(days=1)

    employees = list(
        Employee.objects.values('id', 'name', 'duty', 'is_active', 'card_version')
    )
    records = list(
        AttendanceRecord.objects.filter(
            timestamp__gte=today_start, timestamp__lt=today_end, employee__isnull=False,
        ).order_by('timestamp').values('id', 'employee_id', 'scan_type', 'timestamp')
    )
    for r in records:
        r['timestamp'] = r['timestamp'].isoformat()

    return Response({
        'server_time': now.isoformat(),
        'date': today_start.date().isoformat(),
        'employees': employees,
        'records': records,
    })


@api_view(['POST'])
@permission_classes([CanScanAttendance])
def attendance_scan_status(request):
    """
    POST /api/attendance/scan-status/
    Body: { qr_payload: "..." }

    Read-only preview used by the scanner UI. Verifies the QR the same way
    attendance_scan does, but writes nothing — just reports whether IN/OUT
    is currently allowed and how much of the 4-hour window remains.
    """
    from .qr_utils import verify_qr_payload
    import json as _json

    qr_payload = request.data.get('qr_payload', '')

    try:
        raw = _json.loads(qr_payload)
        raw_eid = raw.get('eid')
    except (ValueError, TypeError, AttributeError):
        return Response({'error': 'Invalid QR code format.'}, status=status.HTTP_400_BAD_REQUEST)

    employee = Employee.objects.filter(id=raw_eid).first()
    if not employee:
        return Response({'error': 'Employee not found.'}, status=status.HTTP_404_NOT_FOUND)

    eid, error = verify_qr_payload(qr_payload, employee.card_version)
    if error:
        return Response({'error': error}, status=status.HTTP_400_BAD_REQUEST)

    officer_emp_id = getattr(getattr(request.user, 'profile', None), 'employee_id', None)
    if officer_emp_id is not None and officer_emp_id == employee.id:
        return Response({'error': 'You cannot scan your own ID.'}, status=status.HTTP_403_FORBIDDEN)

    now_utc = timezone.now()
    now_local = timezone.localtime(now_utc)
    today_start = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timezone.timedelta(days=1)
    today_records = list(
        AttendanceRecord.objects.filter(
            employee=employee,
            timestamp__gte=today_start,
            timestamp__lt=today_end,
        ).order_by('timestamp')
    )

    last = today_records[-1] if today_records else None
    open_arrival = last if last and last.scan_type in ('AM_ARRIVAL', 'PM_ARRIVAL') else None

    # One shift per day: attendance_scan blocks a second IN once ANY arrival
    # exists today ("Already logged IN today"). The preview must match, or the
    # scanner shows an enabled "Logged In" button that always gets refused.
    has_arrival_today = any(r.scan_type in ('AM_ARRIVAL', 'PM_ARRIVAL') for r in today_records)
    can_login = open_arrival is None and not has_arrival_today and len(today_records) < 4
    can_logout = False
    seconds_remaining = 0

    if open_arrival:
        elapsed = now_utc - open_arrival.timestamp
        min_duration = timedelta(hours=4)
        if elapsed >= min_duration:
            can_logout = True
        else:
            seconds_remaining = int((min_duration - elapsed).total_seconds())

    return Response({
        'employee_id': employee.id,
        'employee_name': employee.name,
        'scans_today': len(today_records),
        'last_scan_type': last.scan_type if last else None,
        'last_scan_time': last.timestamp.isoformat() if last else None,
        'can_login': can_login,
        'can_logout': can_logout,
        'seconds_remaining': seconds_remaining,
        'completed': len(today_records) >= 4,
    })





@api_view(['GET'])
@permission_classes([IsAuthenticatedAndActive])
@throttle_classes([AttendanceLiveThrottle])
def attendance_live(request):
    """
    GET /api/attendance/live/
    Returns today's attendance records + unreviewed anomaly count.
    Polled every 5 seconds by the Admin LiveAttendance panel.
    Has its own throttle scope to avoid exhausting the default user rate.
    """
    now = timezone.localtime(timezone.now())   # PHT-aware
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timezone.timedelta(days=1)

    records = AttendanceRecord.objects.filter(
        timestamp__gte=today_start,
        timestamp__lt=today_end,
    ).select_related('employee')

    unreviewed_count = AttendanceAnomaly.objects.filter(
        timestamp__gte=today_start,
        timestamp__lt=today_end,
        reviewed=False,
    ).count()

    return Response({
        'records': AttendanceRecordSerializer(records, many=True).data,
        'unreviewed_anomalies': unreviewed_count,
        'server_time': now.isoformat(),
    })


@api_view(['GET'])
@permission_classes([IsAuthenticatedAndActive])
@throttle_classes([AttendanceAnomaliesThrottle])
def attendance_anomalies(request):
    """
    GET /api/attendance/anomalies/?reviewed=false
    Returns anomalies for the admin review panel.
    Supports filtering by reviewed status.
    """
    qs = AttendanceAnomaly.objects.select_related('employee', 'resolved_by_record')
    reviewed_param = request.query_params.get('reviewed')
    if reviewed_param == 'false':
        qs = qs.filter(reviewed=False)
    elif reviewed_param == 'true':
        qs = qs.filter(reviewed=True)
    # Optional filter by anomaly type prefix (e.g. ?type=LATE_ARRIVAL or ?type=WRONG_SHIFT)
    type_param = request.query_params.get('type')
    if type_param:
        qs = qs.filter(reason__startswith=type_param)
    return Response(AttendanceAnomalySerializer(qs[:100], many=True).data)


@api_view(['POST'])
@permission_classes([IsSuperAdmin])
def attendance_anomaly_review(request, anomaly_id):
    """
    POST /api/attendance/anomalies/<id>/review/
    Body: { action: "dismiss" }
    Marks an anomaly as reviewed without creating a corrective record.
    (The "Create Manual Entry" path goes through attendance_manual with an anomaly_id instead.)
    """
    anomaly = get_object_or_404(AttendanceAnomaly, id=anomaly_id)
    action_type = request.data.get('action', '').lower()

    if action_type != 'dismiss':
        return Response({'error': 'Action must be "dismiss".'}, status=status.HTTP_400_BAD_REQUEST)

    anomaly.reviewed = True
    anomaly.save(update_fields=['reviewed'])
    return Response({'message': 'Anomaly dismissed.', 'id': anomaly.id})


@api_view(['POST'])
@permission_classes([IsSuperAdmin])
def attendance_manual(request):
    """
    POST /api/attendance/manual/
    Body (multipart or JSON): {
        employee_id, scan_type, location (opt), admin_notes (opt),
        anomaly_id (opt — links to the originating anomaly),
        proof_image (file, opt)
    }
    Creates an AttendanceRecord with source=MANUAL.
    If anomaly_id is provided, auto-sets reviewed=True and resolved_by_record.
    """
    employee_id = request.data.get('employee_id')
    scan_type = request.data.get('scan_type')
    location = request.data.get('location', '')
    admin_notes = request.data.get('admin_notes', '').strip()
    anomaly_id = request.data.get('anomaly_id')
    date_str = request.data.get('date') # Expected format "YYYY-MM-DD"
    time_str = request.data.get('time') # Expected format "HH:MM"

    if not admin_notes:
        return Response({'error': 'Admin notes are required for manual entry.'}, status=status.HTTP_400_BAD_REQUEST)

    valid_types = [c[0] for c in AttendanceRecord.SCAN_TYPE_CHOICES]
    if scan_type not in valid_types:
        return Response({'error': f'scan_type must be one of: {valid_types}'}, status=status.HTTP_400_BAD_REQUEST)

    employee = Employee.objects.filter(id=employee_id).first()
    if not employee:
        return Response({'error': 'Employee not found.'}, status=status.HTTP_404_NOT_FOUND)

    # Handle proof image upload to Cloudinary
    proof_file = request.FILES.get('proof_image')
    if not proof_file:
        return Response({'error': 'Photo proof is required for manual entry.'}, status=status.HTTP_400_BAD_REQUEST)

    proof_path = ''
    proof_public_id = ''
    try:
        import cloudinary.uploader
        upload_result = cloudinary.uploader.upload(proof_file, folder="attendance_proofs")
        proof_path      = upload_result.get('secure_url')
        proof_public_id = upload_result.get('public_id', '')
    except Exception as e:
        logger.error("Cloudinary upload failed for attendance proof: %s", e)
        return Response({'error': 'Failed to upload proof image.'}, status=status.HTTP_502_BAD_GATEWAY)

    officer_name, officer_role = _officer_snapshot(request.user)

    # Resolve linked anomaly
    linked_anomaly = None
    if anomaly_id:
        linked_anomaly = AttendanceAnomaly.objects.filter(id=anomaly_id).first()

    # Determine timestamp
    record_timestamp = timezone.now()
    base_local = timezone.localtime(timezone.now())
    
    if date_str and not linked_anomaly:
        try:
            d_parts = date_str.split('-')
            year, month, day = int(d_parts[0]), int(d_parts[1]), int(d_parts[2])
            base_local = base_local.replace(year=year, month=month, day=day)
        except (ValueError, TypeError, IndexError):
            pass

    if time_str:
        try:
            parts = time_str.split(':')
            hour, minute = int(parts[0]), int(parts[1])
            if linked_anomaly:
                base_local = timezone.localtime(linked_anomaly.timestamp)
            record_timestamp = base_local.replace(hour=hour, minute=minute, second=0, microsecond=0)
        except (ValueError, TypeError, IndexError):
            pass

    # Remove any existing record for this employee for the same Category (Arrival/Departure) on this specific day.
    # This prevents having 2 Arrivals (e.g. an AM and a PM) on the same day.
    day_start = base_local.replace(hour=0, minute=0, second=0, microsecond=0)
    day_end = day_start + timezone.timedelta(days=1)
    
    confirm_overwrite = str(request.data.get('confirm_overwrite', 'false')).lower() == 'true'

    is_arrival = scan_type.endswith('_ARRIVAL')
    scan_types_to_replace = ['AM_ARRIVAL', 'PM_ARRIVAL'] if is_arrival else ['AM_DEPARTURE', 'PM_DEPARTURE']

    existing_records = AttendanceRecord.objects.filter(
        employee=employee,
        scan_type__in=scan_types_to_replace,
        timestamp__gte=day_start,
        timestamp__lt=day_end
    )

    if existing_records.exists() and not confirm_overwrite:
        date_display = date_str or base_local.strftime('%Y-%m-%d')
        found_types = list(existing_records.values_list('scan_type', flat=True).distinct())
        found_types_str = " and ".join([t.replace("_", " ") for t in found_types])
        
        return Response(
            {'error': 'OVERWRITE_CONFIRMATION_REQUIRED', 'message': f'An entry already exists for {found_types_str} on {date_display}. Are you sure you want to overwrite it with {scan_type.replace("_", " ")}?'},
            status=status.HTTP_409_CONFLICT
        )

    with transaction.atomic():
        from django.db.models import F, Q
        
        # Late counts are recounted from the records after the change (no add/subtract drift).
        AttendanceAnomaly.objects.filter(
            employee=employee,
            timestamp__gte=day_start,
            timestamp__lt=day_end
        ).filter(
            Q(reason__startswith='LATE_ARRIVAL') | Q(reason__startswith='WRONG_SHIFT')
        ).delete()

        existing_records.delete()

        record = AttendanceRecord.objects.create(
            employee=employee,
            scan_type=scan_type,
            timestamp=record_timestamp,
            scanned_by=request.user,
            scanned_by_name=officer_name,
            scanned_by_role=officer_role,
            source='MANUAL',
            location=location,
            proof_image=proof_path,
            proof_image_public_id=proof_public_id,
            admin_notes=admin_notes,
            linked_anomaly=linked_anomaly,
        )

        # Late / wrong-shift detection runs against the corrected parsed timestamp.
        # Manual Entry is not exempt: backdating to exact threshold to avoid a flag
        # is a data-integrity hole. The check is honest about whatever time gets stored.
        if scan_type in ('AM_ARRIVAL', 'PM_ARRIVAL'):
            _check_arrival_anomalies(employee, scan_type, record_timestamp, request.user)
        else:
            # A departure overwrite can still remove an arrival-day record; keep counts true.
            _recount_tardiness(employee, timezone.localtime(record_timestamp).date())

    # If linked to an anomaly, mark it resolved
    if linked_anomaly:
        linked_anomaly.reviewed = True
        linked_anomaly.resolved_by_record = record
        linked_anomaly.save(update_fields=['reviewed', 'resolved_by_record'])

    cache.delete('dashboard_stats')
    return Response(AttendanceRecordSerializer(record).data, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsSuperAdmin])
def attendance_manual_check(request):
    """
    POST /api/attendance/manual/check/
    Body (JSON): { date: "YYYY-MM-DD",
                   entries: [{ employee_id, scan_type, time: "HH:MM" }, ...] }

    Read-only pre-flight for batch Manual Entry. For each entry reports what
    attendance_manual would do and whether it makes sense, using the same
    "one arrival + one departure per day" rule. Writes nothing.

    status per entry:
      ready      — will be created
      overwrite  — same-category record exists that day (needs confirm_overwrite)
      blocked    — invalid (out before in, time in the future, unknown employee…)
    `notes` holds non-blocking remarks (out with no in, duty mismatch).
    """
    from datetime import datetime as _dt

    date_str = request.data.get('date')
    entries = request.data.get('entries') or []
    if not isinstance(entries, list) or not entries:
        return Response({'error': 'entries must be a non-empty list.'}, status=status.HTTP_400_BAD_REQUEST)
    if len(entries) > 200:
        return Response({'error': 'At most 200 entries per batch.'}, status=status.HTTP_400_BAD_REQUEST)
    try:
        day = _dt.strptime(str(date_str), '%Y-%m-%d').date()
    except (TypeError, ValueError):
        return Response({'error': 'date must be YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

    tz = timezone.get_current_timezone()
    day_start = timezone.make_aware(_dt(day.year, day.month, day.day), tz)
    day_end = day_start + timezone.timedelta(days=1)
    now = timezone.now()
    valid_types = {c[0] for c in AttendanceRecord.SCAN_TYPE_CHOICES}

    emp_ids = {str(e.get('employee_id')) for e in entries}
    employees = {str(e.id): e for e in Employee.objects.filter(id__in=[i for i in emp_ids if i.isdigit()])}
    existing = {}
    for r in AttendanceRecord.objects.filter(
        employee_id__in=[e.id for e in employees.values()],
        timestamp__gte=day_start, timestamp__lt=day_end,
    ).order_by('timestamp'):
        cat = 'in' if r.scan_type.endswith('_ARRIVAL') else 'out'
        existing.setdefault(str(r.employee_id), {})[cat] = r

    def fmt(ts):
        return timezone.localtime(ts).strftime('%I:%M %p').lstrip('0')

    _SCAN_LABEL = {'AM_ARRIVAL': 'AM In', 'AM_DEPARTURE': 'AM Out', 'PM_ARRIVAL': 'PM In', 'PM_DEPARTURE': 'PM Out'}

    # Parse every entry first so in/out pairs inside the batch can be compared.
    parsed = []
    batch_times = {}  # (emp_id, 'in'|'out') -> datetime
    for idx, e in enumerate(entries):
        emp_id = str(e.get('employee_id'))
        scan_type = e.get('scan_type')
        ts = None
        try:
            hh, mm = str(e.get('time') or '').split(':')[:2]
            ts = day_start.replace(hour=int(hh), minute=int(mm))
        except (ValueError, TypeError):
            pass
        cat = 'in' if str(scan_type).endswith('_ARRIVAL') else 'out'
        parsed.append((idx, emp_id, scan_type, ts, cat))
        if ts is not None:
            batch_times[(emp_id, cat)] = ts

    results = []
    for idx, emp_id, scan_type, ts, cat in parsed:
        res = {'index': idx, 'employee_id': emp_id, 'status': 'ready', 'message': '', 'notes': [], 'existing': None}
        emp = employees.get(emp_id)
        if not emp:
            res.update(status='blocked', message='Employee not found.')
        elif scan_type not in valid_types:
            res.update(status='blocked', message='Unknown scan type.')
        elif ts is None:
            res.update(status='blocked', message='Enter a time.')
        elif ts > now:
            res.update(status='blocked', message=f'{fmt(ts)} is later than the current time.')
        else:
            ex = existing.get(emp_id, {})
            same = ex.get(cat)
            if same:
                res['existing'] = {'scan_type': same.scan_type, 'time': fmt(same.timestamp), 'source': same.source}
                res.update(status='overwrite',
                           message=f"Already {'logged in' if cat == 'in' else 'logged out'} at {fmt(same.timestamp)} "
                                   f"({_SCAN_LABEL.get(same.scan_type, same.scan_type)}).")
            # The other half of the day: from this batch if present, else what's recorded.
            other_cat = 'out' if cat == 'in' else 'in'
            other_ts = batch_times.get((emp_id, other_cat))
            if other_ts is None and ex.get(other_cat):
                other_ts = ex[other_cat].timestamp
            if other_ts is not None:
                in_ts, out_ts = (ts, other_ts) if cat == 'in' else (other_ts, ts)
                if out_ts <= in_ts:
                    res.update(status='blocked',
                               message=f'Out time ({fmt(out_ts)}) must be after In time ({fmt(in_ts)}).')
            elif cat == 'out':
                res['notes'].append('No In recorded for this day.')
            is_am = str(scan_type).startswith('AM')
            if (emp.duty == 'AM' and not is_am) or (emp.duty == 'PM' and is_am):
                res['notes'].append(f'{emp.duty} duty, recorded as {"AM" if is_am else "PM"}.')
        results.append(res)

    return Response({'date': day.isoformat(), 'results': results})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def attendance_tardiness(request):
    """
    GET /api/attendance/tardiness/
    Returns tardiness and absence data for all active employees in the given cutoff.
    Includes:
      - late_count, minutes_late_total, late_details (timestamps of late arrivals)
      - absent_count, absent_details (list of missed Mon-Fri working day strings)
    """
    import calendar
    from datetime import datetime, date as date_cls

    now = timezone.localtime(timezone.now())
    try:
        year = int(request.query_params.get('year', now.year))
        month = int(request.query_params.get('month', now.month))
        cutoff = int(request.query_params.get('cutoff', 1 if now.day <= 15 else 2))
    except (ValueError, TypeError):
        year, month = now.year, now.month
        cutoff = 1 if now.day <= 15 else 2

    qs = EmployeeTardinessRecord.objects.filter(
        year=year, month=month, cutoff=cutoff
    ).select_related('employee')

    if cutoff == 1:
        start_dt = timezone.make_aware(datetime(year, month, 1, 0, 0, 0))
        end_dt = timezone.make_aware(datetime(year, month, 15, 23, 59, 59))
    else:
        last_day = calendar.monthrange(year, month)[1]
        start_dt = timezone.make_aware(datetime(year, month, 16, 0, 0, 0))
        end_dt = timezone.make_aware(datetime(year, month, last_day, 23, 59, 59))

    anomalies_qs = AttendanceAnomaly.objects.filter(
        timestamp__gte=start_dt,
        timestamp__lte=end_dt,
        reason__startswith='LATE_ARRIVAL'
    ).order_by('-timestamp')

    lates_by_emp = {}
    for a in anomalies_qs:
        if a.employee_id:
            if a.employee_id not in lates_by_emp:
                lates_by_emp[a.employee_id] = []
            local_ts = timezone.localtime(a.timestamp)
            lates_by_emp[a.employee_id].append({
                'id': a.id,
                'date': local_ts.strftime('%b %d, %Y'),
                'time': local_ts.strftime('%I:%M %p'),
                'reason': a.reason,
            })

    def _status(count):
        if count == 0:
            return 'green'
        elif count <= 2:
            return 'orange'
        return 'red'

    today = timezone.localtime(timezone.now()).date()
    today_start = timezone.make_aware(datetime.combine(today, datetime.min.time()))
    today_end = timezone.make_aware(datetime.combine(today, datetime.max.time()))

    today_logged_in = set(AttendanceRecord.objects.filter(
        timestamp__gte=today_start, timestamp__lte=today_end, scan_type__contains='ARRIVAL'
    ).values_list('employee_id', flat=True))

    today_late_emps = set(AttendanceAnomaly.objects.filter(
        timestamp__gte=today_start, timestamp__lte=today_end, reason__startswith='LATE_ARRIVAL'
    ).values_list('employee_id', flat=True))

    now_time = timezone.localtime(timezone.now()).time()

    def _daily_status(emp_id, duty):
        if emp_id in today_logged_in:
            return 'late' if emp_id in today_late_emps else 'ontime'
        if duty == 'AM' and now_time.hour >= 13:
            return 'absent'
        if duty == 'PM' and now_time.hour >= 18:
            return 'absent'
        if duty not in ['AM', 'PM'] and now_time.hour >= 18:
            return 'absent'
        return 'blank'

    # -- Absence Calculation --------------------------------------------------

    # Fetch DTREndpoint safely -- no 500 if no endpoint has been set yet
    try:
        ep = DTREndpoint.objects.get(month=month, year=year, cutoff=cutoff)
        endpoint_date_cap = ep.endpoint_date
        holiday_day_nums = set(ep.get_holidays())  # list[int] of day-of-month numbers
    except DTREndpoint.DoesNotExist:
        endpoint_date_cap = None
        holiday_day_nums = set()

    # Upper bound = min(natural cutoff end, endpoint_date if set, today)
    upper_bound = end_dt.date()
    if endpoint_date_cap:
        upper_bound = min(upper_bound, endpoint_date_cap)
    upper_bound = min(upper_bound, today)

    # Reconstruct holiday full dates from integer day-of-month numbers scoped to (year, month)
    holiday_dates = set()
    for day_num in holiday_day_nums:
        try:
            holiday_dates.add(date_cls(year, month, day_num))
        except ValueError:
            pass  # invalid day for this month -- skip silently

    # Bulk-fetch arrivals as (emp_id, date) set -- single query, O(1) per-employee lookup
    arrived_set = set(
        AttendanceRecord.objects.filter(
            timestamp__gte=start_dt,
            timestamp__date__lte=upper_bound,
            scan_type__contains='ARRIVAL',
        ).values_list('employee_id', 'timestamp__date')
    )

    cutoff_start_date = start_dt.date()

    def _compute_absences(emp):
        # Lower bound: use start_date if set; else fall back to created_at via localtime().
        # created_at is stored in UTC -- timezone.localtime() prevents off-by-one-day bug
        # for employees created after 16:00 UTC (midnight PHT).
        if emp.start_date:
            lower = max(cutoff_start_date, emp.start_date)
        else:
            lower = max(cutoff_start_date, timezone.localtime(emp.created_at).date())

        # Upper bound: clamp by end_date if set.
        # Note: currently defensive/dead code -- archiving also sets is_active=False,
        # excluding the employee from the queryset entirely. Kept future-safe.
        upper = upper_bound
        if emp.end_date:
            upper = min(upper, emp.end_date)

        absent_dates = []
        cursor = lower
        while cursor <= upper:
            # Only count Mon-Fri working days that are not holidays
            if cursor.weekday() < 5 and cursor not in holiday_dates:
                # Today partial-day exemption: do not flag absent until shift window closes
                if cursor == today:
                    skip = False
                    if emp.duty == 'AM' and now_time.hour < 13:
                        skip = True
                    elif emp.duty != 'AM' and now_time.hour < 18:
                        skip = True
                    if skip:
                        if cursor.day < calendar.monthrange(cursor.year, cursor.month)[1]:
                            cursor = cursor.replace(day=cursor.day + 1)
                        elif cursor.month == 12:
                            cursor = date_cls(cursor.year + 1, 1, 1)
                        else:
                            cursor = date_cls(cursor.year, cursor.month + 1, 1)
                        continue

                if (emp.id, cursor) not in arrived_set:
                    absent_dates.append(cursor)

            # Advance cursor by one day
            if cursor.day < calendar.monthrange(cursor.year, cursor.month)[1]:
                cursor = cursor.replace(day=cursor.day + 1)
            elif cursor.month == 12:
                cursor = date_cls(cursor.year + 1, 1, 1)
            else:
                cursor = date_cls(cursor.year, cursor.month + 1, 1)

        return len(absent_dates), [d.strftime('%b %d, %Y') for d in absent_dates]

    # -- Build response -------------------------------------------------------

    records_by_emp = {r.employee_id: r for r in qs}
    results = []
    emp_qs = Employee.objects.select_related('user_profile').filter(is_active=True).order_by('name')
    if request.query_params.get('mine') in ('1', 'true'):
        # Only the signed-in user's own employee record (empty if they have none,
        # e.g. a standalone admin account). My Dashboard uses this.
        own_id = getattr(getattr(request.user, 'profile', None), 'employee_id', None)
        emp_qs = emp_qs.filter(id=own_id) if own_id else emp_qs.none()
    for emp in emp_qs:
        r = records_by_emp.get(emp.id)
        absent_count, absent_details = _compute_absences(emp)
        results.append({
            'employee_id': emp.id,
            'name': emp.name,
            'duty': emp.duty,
            'late_count': r.late_count if r else 0,
            'minutes_late_total': r.minutes_late_total if r else 0,
            'status': _status(r.late_count if r else 0),
            'daily_status': _daily_status(emp.id, emp.duty),
            'late_details': lates_by_emp.get(emp.id, []),
            'absent_count': absent_count,
            'absent_details': absent_details,
        })
    return Response(results)



@api_view(['GET'])
@permission_classes([IsAuthenticated])
def attendance_employee(request, employee_id):
    """
    GET /api/attendance/employee/<id>/?month=7&year=2026&cutoff=1
    Returns attendance records for one employee, filtered by period.
    Used by the DTR generator's "From Attendance Logs" mode.
    """
    employee = Employee.objects.filter(id=employee_id).first()
    if not employee:
        return Response({'error': 'Employee not found.'}, status=status.HTTP_404_NOT_FOUND)

    qs = AttendanceRecord.objects.filter(employee=employee).order_by('timestamp')

    # Date-range mode: ?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD
    # Takes priority over year/month/cutoff mode when both date params are present.
    date_from_raw = request.query_params.get('date_from')
    date_to_raw = request.query_params.get('date_to')
    if date_from_raw and date_to_raw:
        from datetime import date as date_type
        try:
            date_from = date_type.fromisoformat(date_from_raw)
            date_to = date_type.fromisoformat(date_to_raw)
        except ValueError:
            return Response({'error': 'date_from and date_to must be YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)
        # Filter by server-local date using __date lookups
        qs = qs.filter(timestamp__date__gte=date_from, timestamp__date__lte=date_to)
        return Response(AttendanceRecordSerializer(qs, many=True).data)

    # Standard period mode: ?year=&month=&cutoff=
    year = request.query_params.get('year')
    month = request.query_params.get('month')
    if year and month:
        qs = qs.filter(timestamp__year=int(year), timestamp__month=int(month))

    cutoff = request.query_params.get('cutoff')
    if cutoff:
        if int(cutoff) == 1:
            qs = qs.filter(timestamp__day__lte=15)
        elif int(cutoff) == 16:
            qs = qs.filter(timestamp__day__gte=16)

    return Response(AttendanceRecordSerializer(qs, many=True).data)


# ── GET/POST /api/dtr/endpoint/ ───────────────────────────────────────────────
@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def dtr_endpoint_view(request):
    """
    GET  /api/dtr/endpoint/?month=&year=&cutoff=
         Returns the DTREndpoint for that period, or 404 if none exists yet.

    POST /api/dtr/endpoint/  { month, year, cutoff, endpoint_date }
         Creates or updates the endpoint for that period.
         Requires CanManageDTR permission for writes.
         Writes an ActivityLog entry when an *existing* endpoint is changed.
    """
    from datetime import date as date_type
    from .permissions import CanManageDTR as CanManageDTRPerm

    if request.method == 'GET':
        month = request.query_params.get('month')
        year = request.query_params.get('year')
        cutoff = request.query_params.get('cutoff')
        if not all([month, year, cutoff]):
            return Response({'error': 'month, year, and cutoff are required.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            ep = DTREndpoint.objects.get(month=int(month), year=int(year), cutoff=int(cutoff))
        except DTREndpoint.DoesNotExist:
            return Response({'error': 'No endpoint set for this period.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(DTREndpointSerializer(ep).data)

    # POST — require CanManageDTR
    perm = CanManageDTRPerm()
    if not perm.has_permission(request, None):
        return Response({'error': 'Only DTR managers can set endpoints.'}, status=status.HTTP_403_FORBIDDEN)

    month = request.data.get('month')
    year = request.data.get('year')
    cutoff = request.data.get('cutoff')
    endpoint_date_raw = request.data.get('endpoint_date')
    # Optional list of integer day numbers that were holidays during this cutoff.
    # Must be stored via set_holidays() / json.dumps — never directly in update_or_create's
    # defaults dict, which would write a raw Python list into a TextField.
    holidays_raw = request.data.get('holidays', [])

    if not all([month, year, cutoff, endpoint_date_raw]):
        return Response({'error': 'month, year, cutoff, and endpoint_date are required.'}, status=status.HTTP_400_BAD_REQUEST)

    # Validate holidays is a list of ints
    try:
        holidays_list = [int(d) for d in holidays_raw] if holidays_raw else []
    except (TypeError, ValueError):
        return Response({'error': 'holidays must be a list of day numbers.'}, status=status.HTTP_400_BAD_REQUEST)

    # Look for existing record to detect if this is an update (for audit log)
    old_ep = DTREndpoint.objects.filter(month=int(month), year=int(year), cutoff=int(cutoff)).first()
    old_date = old_ep.endpoint_date if old_ep else None

    ep, created = DTREndpoint.objects.update_or_create(
        month=int(month),
        year=int(year),
        cutoff=int(cutoff),
        defaults={
            'endpoint_date': endpoint_date_raw,
            'set_by': request.user,
        }
    )

    # Persist holidays separately via the model helper — holidays_json is a TextField
    # and must be JSON-encoded, not written as a raw Python object.
    ep.set_holidays(holidays_list)
    ep.save(update_fields=['holidays_json'])

    # Write audit log only for retroactive edits (not the initial creation)
    if not created and old_date and str(old_date) != str(endpoint_date_raw):
        ActivityLog.objects.create(
            user=request.user,
            action='Changed DTR Endpoint',
            description=(
                f"Changed DTR endpoint for {month}/{year} cutoff {cutoff} "
                f"from {old_date} to {endpoint_date_raw}."
            )
        )

    return Response(DTREndpointSerializer(ep).data, status=status.HTTP_200_OK if not created else status.HTTP_201_CREATED)


@api_view(['GET', 'POST'])
@permission_classes([CanIssueQRCards])
def attendance_generate_qr(request, employee_id):
    """
    GET /api/attendance/generate-qr/<employee_id>/
    Returns the signed QR payload.
    POST /api/attendance/generate-qr/<employee_id>/
    Reissues the card by incrementing card_version, invalidating all old cards.
    """
    from .qr_utils import generate_qr_payload
    from django.core.cache import cache

    employee = Employee.objects.filter(id=employee_id).first()
    if not employee:
        return Response({'error': 'Employee not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'POST':
        employee.card_version += 1
        employee.has_qr_code = True
        employee.save(update_fields=['card_version', 'has_qr_code'])
    elif not employee.has_qr_code:
        employee.has_qr_code = True
        employee.save(update_fields=['has_qr_code'])

    payload = generate_qr_payload(employee.id, employee.card_version)
    return Response({
        'qr_payload': payload,
        'employee_id': employee.id,
        'employee_name': employee.name,
        'card_version': employee.card_version,
    })

@api_view(['GET'])
@permission_classes([IsAuthenticatedAndActive])
@throttle_classes([AttendanceStatsThrottle])
def attendance_stats(request):
    """
    Returns aggregated stats (total logs, anomalies, hours rendered).
    Modes:
      - Default: returns week/month/year aggregates (cached).
      - ?period=day&date=YYYY-MM-DD: returns a single-day aggregate keyed as 'day'.
    """
    period = request.query_params.get('period')
    date_str = request.query_params.get('date')

    cache_key = f"attendance_stats:{period or 'default'}:{date_str or ''}"
    cached = cache.get(cache_key)
    if cached is not None:
        return Response(cached)

    now = timezone.localtime(timezone.now())
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    def _get_stats_from_list(recs, anoms):
        logs_count = len(recs)
        anomalies_count = len(anoms)
        qr_count = sum(1 for r in recs if r['source'] == 'SCAN')
        manual_count = sum(1 for r in recs if r['source'] == 'MANUAL')

        from collections import defaultdict
        shifts = defaultdict(lambda: {'arr': None, 'dep': None})
        for r in recs:
            date_key = timezone.localtime(r['timestamp']).date()
            session = 'AM' if 'AM' in r['scan_type'] else 'PM'
            key = (r['employee_id'], date_key, session)
            if 'ARRIVAL' in r['scan_type']:
                shifts[key]['arr'] = r
            elif 'DEPARTURE' in r['scan_type']:
                shifts[key]['dep'] = r

        total_seconds = 0
        for v in shifts.values():
            if v['arr'] and v['dep'] and v['dep']['timestamp'] > v['arr']['timestamp']:
                total_seconds += (v['dep']['timestamp'] - v['arr']['timestamp']).total_seconds()

        hours_rendered = round(total_seconds / 3600, 1)
        anomaly_rate = round((anomalies_count / logs_count * 100) if logs_count else 0, 1)

        return {
            'total_logs': logs_count,
            'anomalies': anomalies_count,
            'anomaly_rate': anomaly_rate,
            'hours_rendered': hours_rendered,
            'qr_count': qr_count,
            'manual_count': manual_count,
        }

    if period == 'day' and date_str:
        try:
            target_date = timezone.datetime.strptime(date_str, '%Y-%m-%d').date()
        except ValueError:
            target_date = now.date()
        day_start = timezone.make_aware(timezone.datetime.combine(target_date, timezone.datetime.min.time()))
        day_end = day_start + timedelta(days=1)
        
        recs = list(AttendanceRecord.objects.filter(timestamp__gte=day_start, timestamp__lt=day_end).values('employee_id', 'scan_type', 'timestamp', 'source'))
        anoms = list(AttendanceAnomaly.objects.filter(timestamp__gte=day_start, timestamp__lt=day_end).values('id', 'timestamp'))
        
        response_data = {'day': _get_stats_from_list(recs, anoms)}
    else:
        # Default: week / month / year-to-date
        this_week_start = today_start - timedelta(days=now.weekday())
        this_month_start = today_start.replace(day=1)
        this_year_start = today_start.replace(month=1, day=1)
        
        # Single fetch for the year
        all_recs = list(AttendanceRecord.objects.filter(timestamp__gte=this_year_start).values('employee_id', 'scan_type', 'timestamp', 'source'))
        all_anoms = list(AttendanceAnomaly.objects.filter(timestamp__gte=this_year_start).values('id', 'timestamp'))
        
        # Slice for week and month
        week_recs = [r for r in all_recs if r['timestamp'] >= this_week_start]
        week_anoms = [a for a in all_anoms if a['timestamp'] >= this_week_start]
        
        month_recs = [r for r in all_recs if r['timestamp'] >= this_month_start]
        month_anoms = [a for a in all_anoms if a['timestamp'] >= this_month_start]
        
        response_data = {
            'week': _get_stats_from_list(week_recs, week_anoms),
                'month': _get_stats_from_list(month_recs, month_anoms),
            'year': _get_stats_from_list(all_recs, all_anoms)
        }

    cache.set(cache_key, response_data, 60)
    return Response(response_data)


@api_view(['GET'])
@permission_classes([IsAuthenticatedAndActive])
def attendance_leaderboard(request):
    from datetime import timedelta
    start_date = timezone.localtime(timezone.now()).date() - timedelta(days=30)
    start_datetime = timezone.make_aware(timezone.datetime.combine(start_date, timezone.datetime.min.time()))
    
    logs = AttendanceRecord.objects.filter(timestamp__gte=start_datetime, employee__isnull=False).select_related('employee')
    
    present_counts = {}
    early_counts = {}
    
    for log in logs:
        emp_id = log.employee.id
        emp_name = log.employee.name
        if emp_id not in present_counts:
            present_counts[emp_id] = {'name': emp_name, 'count': 0}
            early_counts[emp_id] = {'name': emp_name, 'count': 0}
            
        if 'ARRIVAL' in log.scan_type:
            present_counts[emp_id]['count'] += 1
            
        local_time = timezone.localtime(log.timestamp)
        if log.scan_type == 'AM_ARRIVAL' and (local_time.hour < 8 or (local_time.hour == 8 and local_time.minute == 0)):
            early_counts[emp_id]['count'] += 1
        elif log.scan_type == 'PM_ARRIVAL' and (local_time.hour < 13 or (local_time.hour == 13 and local_time.minute == 0)):
            early_counts[emp_id]['count'] += 1

    top_present = sorted(present_counts.values(), key=lambda x: x['count'], reverse=True)[:5]
    top_early = sorted(early_counts.values(), key=lambda x: x['count'], reverse=True)[:5]
    
    return Response({
        'most_present': top_present,
        'most_early': top_early
    })


@api_view(['GET'])
@permission_classes([IsAuthenticatedAndActive])
@throttle_classes([AttendanceHistoryThrottle])
def attendance_history(request):
    """
    GET /api/attendance/history/?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD[&group_by=day|week|month|year]
    - Without group_by: returns raw records list (existing behaviour).
    - With group_by: returns bucketed counts [{label, count, date}] for chart rendering.
    """
    start_date_str = request.query_params.get('start_date')
    end_date_str = request.query_params.get('end_date')
    group_by = request.query_params.get('group_by')  # 'day' | 'week' | 'month' | 'year'

    now = timezone.localtime(timezone.now())

    if start_date_str:
        try:
            start_date = timezone.datetime.strptime(start_date_str, '%Y-%m-%d').date()
        except ValueError:
            start_date = now.date() - timedelta(days=7)
    else:
        start_date = now.date() - timedelta(days=7)

    if end_date_str:
        try:
            end_date = timezone.datetime.strptime(end_date_str, '%Y-%m-%d').date()
        except ValueError:
            end_date = now.date()
    else:
        end_date = now.date()

    start_datetime = timezone.make_aware(timezone.datetime.combine(start_date, timezone.datetime.min.time()))
    end_datetime = timezone.make_aware(timezone.datetime.combine(end_date, timezone.datetime.max.time()))

    records_qs = AttendanceRecord.objects.filter(
        timestamp__gte=start_datetime,
        timestamp__lte=end_datetime
    ).select_related('employee').order_by('timestamp')

    if group_by:
        from django.core.cache import cache
        cache_key = f"attendance_history:{start_date_str}:{end_date_str}:{group_by}"
        cached = cache.get(cache_key)
        if cached is not None:
            return Response(cached)

        try:
            # Return bucketed counts for charts — aggregated from daily metrics
            from collections import defaultdict
            import datetime as dt_module
            from .models import Employee, AttendanceAnomaly
    
            total_active_employees = Employee.objects.filter(is_active=True).count()
            
            daily_stats = defaultdict(lambda: {
                'present_employees': set(),
                'late': 0,
                'wrong_shift': 0,
                'qr_count': 0,
                'manual_count': 0,
                'label': '',
            })
            
            curr_date = start_date
            while curr_date <= end_date:
                date_str = curr_date.strftime('%Y-%m-%d')
                if group_by == 'day':
                    label = date_str
                elif group_by == 'week':
                    week_start = curr_date - dt_module.timedelta(days=curr_date.weekday())
                    label = week_start.strftime('%Y-%m-%d')
                elif group_by == 'month':
                    label = curr_date.strftime('%Y-%m')
                elif group_by == 'year':
                    label = curr_date.strftime('%Y')
                else:
                    label = date_str
                    
                daily_stats[date_str]['label'] = label
                curr_date += dt_module.timedelta(days=1)
                
            for r in records_qs:
                local_ts = timezone.localtime(r.timestamp)
                date_str = local_ts.strftime('%Y-%m-%d')
                if date_str in daily_stats:
                    if r.employee_id:
                        daily_stats[date_str]['present_employees'].add(r.employee_id)
                    if r.source == 'SCAN':
                        daily_stats[date_str]['qr_count'] += 1
                    elif r.source == 'MANUAL':
                        daily_stats[date_str]['manual_count'] += 1
    
            anomalies_qs = AttendanceAnomaly.objects.filter(
                timestamp__gte=start_datetime,
                timestamp__lte=end_datetime
            )
            for a in anomalies_qs:
                local_ts = timezone.localtime(a.timestamp)
                date_str = local_ts.strftime('%Y-%m-%d')
                if date_str in daily_stats:
                    reason = (a.reason or '').upper()
                    if 'LATE' in reason:
                        daily_stats[date_str]['late'] += 1
                    if 'SHIFT' in reason:
                        daily_stats[date_str]['wrong_shift'] += 1
                        
            today_str = now.strftime('%Y-%m-%d')
            buckets = {}
            for date_str, stats in daily_stats.items():
                dt = dt_module.datetime.strptime(date_str, '%Y-%m-%d')
                is_sunday = dt.weekday() == 6
                
                label = stats['label']
                if label not in buckets:
                    buckets[label] = {
                        'label': label,
                        'present': 0,
                        'absent': 0,
                        'late': 0,
                        'wrong_shift': 0,
                        'qr_count': 0,
                        'manual_count': 0,
                    }
                    
                presents = len(stats['present_employees'])
                absents = max(0, total_active_employees - presents)
                
                # Defer counting absents for the current day until midnight
                if is_sunday or date_str == today_str:
                    absents = 0
                    
                buckets[label]['present'] += presents
                buckets[label]['absent'] += absents
                buckets[label]['late'] += stats['late']
                buckets[label]['wrong_shift'] += stats['wrong_shift']
                buckets[label]['qr_count'] += stats['qr_count']
                buckets[label]['manual_count'] += stats['manual_count']
                
            chart_data = [buckets[k] for k in sorted(buckets.keys())]
            result = {'chart_data': chart_data, 'group_by': group_by}
            cache.set(cache_key, result, 60)
            return Response(result)
        except Exception as e:
            import traceback
            return Response({'error': traceback.format_exc()}, status=500)

    # Default: raw records list
    return Response({
        'records': AttendanceRecordSerializer(records_qs.order_by('-timestamp'), many=True).data,
    })