"""
Treasury ledger helpers shared by the API, the fix_treasury command and
migration 0030.

How the fund balance works
--------------------------
    balance = SUM(FundPayment.amount) + deposits - withdrawals

FUND_EDIT_ADD / FUND_EDIT_SUB rows record a batch of FundPayment edits that
were already saved, so they never change today's balance a second time.
They DID change the balance at the moment they happened, though: before a
"+PHP 320 fund edit" the collections were PHP 320 lower. So for the history
each row moves the balance by:

    DEPOSIT        +amount        WITHDRAWAL     -amount
    FUND_EDIT_ADD  +amount        FUND_EDIT_SUB  -amount

running_balance on each row is the balance right AFTER that row. The Fund
Logs panel shows "previous balance" as running_balance minus that effect, so
the rows only line up if every running_balance follows this chain.
"""
from decimal import Decimal

from django.db.models import Sum

ADD_TYPES = ('DEPOSIT', 'FUND_EDIT_ADD')
SUB_TYPES = ('WITHDRAWAL', 'FUND_EDIT_SUB')


def tx_effect(transaction_type, amount):
    """How much this row moved the balance (signed)."""
    if transaction_type in ADD_TYPES:
        return amount
    if transaction_type in SUB_TYPES:
        return -amount
    return Decimal('0')


def current_balance(TreasuryTransaction, FundPayment):
    contributions = FundPayment.objects.aggregate(t=Sum('amount'))['t'] or Decimal('0')
    deposits = TreasuryTransaction.objects.filter(transaction_type='DEPOSIT').aggregate(t=Sum('amount'))['t'] or Decimal('0')
    withdrawals = TreasuryTransaction.objects.filter(transaction_type='WITHDRAWAL').aggregate(t=Sum('amount'))['t'] or Decimal('0')
    return contributions + deposits - withdrawals


def recalculate_running_balances(TreasuryTransaction, FundPayment):
    """
    Rewrite running_balance on every row so the whole history chains.

    Works backwards from today's true balance: the newest row ends at the
    current balance, and each older row ends where the next one started.
    Only running_balance is changed; amounts, descriptions and dates are not
    touched. Collections that were never logged as a fund edit (for example
    from the Google Sheets sync) end up in the opening balance.

    Takes the model classes so a migration can pass its historical models.
    Returns (rows_updated, total_rows, opening_balance, closing_balance).
    """
    closing = current_balance(TreasuryTransaction, FundPayment)
    rows = list(TreasuryTransaction.objects.order_by('-created_at', '-pk'))
    balance = closing
    updated = 0
    for tx in rows:  # newest first
        if tx.running_balance != balance:
            tx.running_balance = balance
            tx.save(update_fields=['running_balance'])
            updated += 1
        balance -= tx_effect(tx.transaction_type, tx.amount)
    return updated, len(rows), balance, closing


def opening_balance(TreasuryTransaction):
    """Balance before the oldest logged row (None when there are no rows)."""
    first = TreasuryTransaction.objects.order_by('created_at', 'pk').first()
    if first is None:
        return None
    return first.running_balance - tx_effect(first.transaction_type, first.amount)
