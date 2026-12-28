"""
Fund editing used to be decided by a fixed list in code (SuperAdmin, President,
Vice President, Treasurer, Auditor) while the System Settings toggle "Manage
Funds" was only given to SuperAdmin. Now the server follows the toggles, so give
"Manage Funds" to the roles that could already edit funds. Nothing is removed,
and roles that already have it are left alone.
"""
from django.db import migrations

FUND_ROLES = ('President', 'Vice President', 'Treasurer', 'Auditor')


def grant(apps, schema_editor):
    SystemSettings = apps.get_model('dtr_api', 'SystemSettings')
    for s in SystemSettings.objects.all():
        caps = s.role_capabilities or {}
        changed = False
        for role in FUND_ROLES:
            data = caps.get(role)
            if not isinstance(data, dict):
                continue
            lst = list(data.get('capabilities') or [])
            if 'can_manage_funds' not in lst:
                lst.append('can_manage_funds')
                data['capabilities'] = lst
                changed = True
        if changed:
            s.role_capabilities = caps
            s.save(update_fields=['role_capabilities'])


class Migration(migrations.Migration):
    dependencies = [
        ('dtr_api', '0030_recalculate_treasury_balances'),
    ]
    operations = [migrations.RunPython(grant, migrations.RunPython.noop)]
