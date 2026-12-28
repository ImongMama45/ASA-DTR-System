"""
Recount every per-cutoff late counter from the attendance records.

Late counts used to be added and subtracted as scans came in and were
corrected, using whatever duty and late time applied at that moment, so they
could drift (even below zero). Arrivals after noon were also filed as PM, so an
AM-duty SA who came in at 12:15 was never counted late.

The new rule (same as views._recount_tardiness): for each day, the first
arrival in the employee's own duty session counts, and it is late when it is
at least one whole minute past that session's late time. Only the counters
change; no attendance record is touched.
"""
import calendar
from datetime import datetime, time, timedelta

from django.db import migrations
from django.utils import timezone


def recount(apps, schema_editor):
    Employee = apps.get_model('dtr_api', 'Employee')
    AttendanceRecord = apps.get_model('dtr_api', 'AttendanceRecord')
    Tardiness = apps.get_model('dtr_api', 'EmployeeTardinessRecord')
    SystemSettings = apps.get_model('dtr_api', 'SystemSettings')

    s = SystemSettings.objects.filter(pk=1).first()
    thr = {
        'AM': (s.late_threshold_am if s and s.late_threshold_am else time(8, 0)),
        'PM': (s.late_threshold_pm if s and s.late_threshold_pm else time(13, 0)),
    }
    duty_of = dict(Employee.objects.values_list('id', 'duty'))

    first_arrival = {}  # (emp, date, session) -> local datetime
    for eid, scan_type, ts in AttendanceRecord.objects.filter(
        employee_id__isnull=False, scan_type__in=('AM_ARRIVAL', 'PM_ARRIVAL'),
    ).order_by('timestamp').values_list('employee_id', 'scan_type', 'timestamp'):
        local = timezone.localtime(ts)
        first_arrival.setdefault((eid, local.date(), scan_type[:2]), local)

    totals = {}  # (emp, year, month, cutoff) -> [count, minutes]
    for (eid, day, session), local in first_arrival.items():
        if session != (duty_of.get(eid) or 'AM'):
            continue  # wrong shift never counts as late
        key = (eid, day.year, day.month, 1 if day.day <= 15 else 2)
        totals.setdefault(key, [0, 0])
        late = (local.hour * 60 + local.minute) - (thr[session].hour * 60 + thr[session].minute)
        if late > 0:
            totals[key][0] += 1
            totals[key][1] += late

    # Zero out existing counters first, then write the recounted values.
    Tardiness.objects.update(late_count=0, minutes_late_total=0)
    for (eid, y, m, c), (count, minutes) in totals.items():
        if eid not in duty_of:
            continue
        Tardiness.objects.update_or_create(
            employee_id=eid, year=y, month=m, cutoff=c,
            defaults={'late_count': count, 'minutes_late_total': minutes},
        )


class Migration(migrations.Migration):
    dependencies = [
        ('dtr_api', '0031_grant_fund_capability'),
    ]
    operations = [migrations.RunPython(recount, migrations.RunPython.noop)]
