"""
Data fix: rewrite TreasuryTransaction.running_balance so the Fund Logs line up.

Rows saved before the fund-edit double-count fix were given balances by the
old formula, so a card's "previous balance" did not match the card before it
(e.g. one card ended at PHP 5,821 and the next began at PHP 11,611).

This runs automatically on deploy (build.sh runs `migrate`), so no Render
shell is needed. It only changes running_balance; no rows are added or
deleted and no amounts change. Safe to run again: it gives the same result.

The logic is copied here (not imported) so this migration keeps behaving the
same even if dtr_api/treasury_ledger.py changes later.
"""
from decimal import Decimal

from django.db import migrations
from django.db.models import Sum


def recalc(apps, schema_editor):
    TreasuryTransaction = apps.get_model('dtr_api', 'TreasuryTransaction')
    FundPayment = apps.get_model('dtr_api', 'FundPayment')

    contributions = FundPayment.objects.aggregate(t=Sum('amount'))['t'] or Decimal('0')
    deposits = TreasuryTransaction.objects.filter(transaction_type='DEPOSIT').aggregate(t=Sum('amount'))['t'] or Decimal('0')
    withdrawals = TreasuryTransaction.objects.filter(transaction_type='WITHDRAWAL').aggregate(t=Sum('amount'))['t'] or Decimal('0')
    balance = contributions + deposits - withdrawals

    for tx in TreasuryTransaction.objects.order_by('-created_at', '-pk'):
        if tx.running_balance != balance:
            tx.running_balance = balance
            tx.save(update_fields=['running_balance'])
        if tx.transaction_type in ('DEPOSIT', 'FUND_EDIT_ADD'):
            balance -= tx.amount
        elif tx.transaction_type in ('WITHDRAWAL', 'FUND_EDIT_SUB'):
            balance += tx.amount


class Migration(migrations.Migration):

    dependencies = [
        ('dtr_api', '0029_attendance_offline_scan'),
    ]

    operations = [
        migrations.RunPython(recalc, migrations.RunPython.noop),
    ]
