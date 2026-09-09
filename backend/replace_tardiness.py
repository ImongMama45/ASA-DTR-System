new_fn = """
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def attendance_tardiness(request):
    \"\"\"
    GET /api/attendance/tardiness/
    Returns tardiness and absence data for all active employees in the given cutoff.
    Includes:
      - late_count, minutes_late_total, late_details (timestamps of late arrivals)
      - absent_count, absent_details (list of missed Mon-Fri working day strings)
    \"\"\"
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
    for emp in Employee.objects.filter(is_active=True).order_by('name'):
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
"""

with open('backend/dtr_api/views.py', 'r', encoding='utf-8') as f:
    content = f.read()

marker1 = "\n@api_view(['GET'])\n@permission_classes([IsAuthenticated])\ndef attendance_tardiness(request):"
marker2 = "\n\n\n\n@api_view(['GET'])\n@permission_classes([IsAuthenticated])\ndef attendance_employee"

start = content.find(marker1)
end = content.find(marker2, start)

new_content = content[:start] + new_fn + '\n\n\n' + content[end+4:]

with open('backend/dtr_api/views.py', 'w', encoding='utf-8') as f:
    f.write(new_content)

print('Done. Lines:', len(new_content.splitlines()))
