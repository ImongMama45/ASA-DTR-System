"""
Custom DRF permission classes for the DTR system RBAC model.

Rule of thumb:
- Safe (read) methods are allowed for any authenticated user.
- Write methods are gated by role.
- SuperAdmin passes every check unconditionally.
"""
from rest_framework.permissions import BasePermission, SAFE_METHODS

# Capability keys. Which roles hold them is set in System Settings
# (SystemSettings.role_capabilities); the server enforces exactly that, so the
# toggles on the System Settings page are the single source of truth.
CAP_EMPLOYEES = 'can_manage_employees'
CAP_DTR = 'can_create_dtr'
CAP_SCAN = 'can_scan_attendance'
CAP_USERS = 'can_view_users'
CAP_STORAGE = 'can_manage_storage'
CAP_FUNDS = 'can_manage_funds'
CAP_SYSTEM = 'can_access_system_settings'


def _role(request_or_user):
    """Return the role string from the user's profile, or None if unavailable."""
    user = getattr(request_or_user, 'user', request_or_user)
    try:
        return user.profile.role
    except AttributeError:
        return None
    except Exception:
        return None


def role_caps(role):
    """Capabilities granted to a role name, per System Settings."""
    if not role:
        return set()
    from .system_settings_views import get_cached_settings
    try:
        caps = (get_cached_settings().role_capabilities or {}).get(role, {})
    except Exception:
        from .models import DEFAULT_ROLE_CAPABILITIES
        caps = DEFAULT_ROLE_CAPABILITIES.get(role, {})
    return set(caps.get('capabilities', []))


def user_caps(request_or_user):
    """Capabilities of the signed-in user. The SuperAdmin role always has every one."""
    user = getattr(request_or_user, 'user', request_or_user)
    if not (user and user.is_authenticated and user.is_active):
        return set()
    role = _role(user)
    caps = role_caps(role)
    if role == 'SuperAdmin':
        caps |= {CAP_EMPLOYEES, CAP_DTR, CAP_SCAN, CAP_USERS, CAP_STORAGE, CAP_FUNDS, CAP_SYSTEM}
    return caps


def has_cap(request_or_user, cap):
    return cap in user_caps(request_or_user)


def is_system_admin(request_or_user):
    """SuperAdmin role, or any role given System Settings access."""
    return has_cap(request_or_user, CAP_SYSTEM)


class IsAuthenticatedAndActive(BasePermission):
    """Baseline: user must be logged in AND their Django account must be active."""
    message = "Authentication required."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_active)


class IsOfficer(BasePermission):
    """Only Officers (non-Member roles)."""
    message = "Only Officers can perform this action."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated and request.user.is_active):
            return False
        role = _role(request)
        return role is not None and role != 'Member'


class IsSuperAdmin(BasePermission):
    """System admins only (SuperAdmin, or a role given System Settings access).
    Used for destructive operations."""
    message = "Only a system admin can perform this action."

    def has_permission(self, request, view):
        return is_system_admin(request)


class _CapPermission(BasePermission):
    """Reads are open to any signed-in user; writes need `cap`."""
    cap = None
    read_needs_cap = False

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated and request.user.is_active):
            return False
        if request.method in SAFE_METHODS and not self.read_needs_cap:
            return True
        return has_cap(request, self.cap)


class CanManageEmployees(_CapPermission):
    """Write employee data: roles with "Manage Employees". Everyone signed in can read."""
    message = "Your role does not have permission to edit employee records."
    cap = CAP_EMPLOYEES


class CanIssueQRCards(_CapPermission):
    """View, create or revoke attendance QR cards: "Manage Employees", reads included.
    A QR card lets its holder be scanned in, so it is never open to everyone."""
    message = "Your role does not have permission to manage QR cards."
    cap = CAP_EMPLOYEES
    read_needs_cap = True


class CanManageDTR(_CapPermission):
    """Read and write DTR batches: roles with "Create & Export DTRs"."""
    message = "Your role does not have permission to manage DTR records."
    cap = CAP_DTR
    read_needs_cap = True


class CanManageFunds(_CapPermission):
    """Write fund records: roles with "Manage Funds". Everyone signed in can read."""
    message = "Your role does not have permission to edit fund records."
    cap = CAP_FUNDS


class CanViewUsers(_CapPermission):
    message = "Your role does not have permission to manage user accounts."
    cap = CAP_USERS
    read_needs_cap = True


class CanManageStorage(_CapPermission):
    message = "Your role does not have permission to manage data and storage."
    cap = CAP_STORAGE
    read_needs_cap = True


class CanAccessAttachment(BasePermission):
    """
    Custom permission for uploading and downloading attachments.
    Uploads (POST) check request.data for the target type.
    Downloads (GET) check the attachment object directly.
    """
    message = "You do not have permission to access this attachment."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated and request.user.is_active):
            return False
            
        # For downloads, we rely on has_object_permission
        if request.method in SAFE_METHODS:
            return True
            
        # For uploads (POST), check the target ID in the request data
        if request.data.get('employee_id'):
            return has_cap(request, CAP_EMPLOYEES)
        elif request.data.get('dtr_batch_id'):
            return has_cap(request, CAP_DTR)
        elif request.data.get('fund_payment_id'):
            return has_cap(request, CAP_FUNDS)
            
        # If no valid target is provided, deny. (The view will also validate this).
        return False

    def has_object_permission(self, request, view, obj):
        
        # Read access mirrors the parent record's visibility
        if request.method in SAFE_METHODS:
            if obj.employee_id:
                return True  # All authenticated users can view employees
            if obj.fund_payment_id:
                return True  # All authenticated users can view fund payments
            if obj.dtr_batch_id:
                return has_cap(request, CAP_DTR)  # Only DTR managers can view batches
            return False
            
        # Write access remains strictly locked to managers
        if obj.employee_id:
            return has_cap(request, CAP_EMPLOYEES)
        elif obj.dtr_batch_id:
            return has_cap(request, CAP_DTR)
        elif obj.fund_payment_id:
            return has_cap(request, CAP_FUNDS)
            
        return False


class CanScanAttendance(BasePermission):
    """Operate the attendance scanner: roles with "Scan QR Attendance"."""
    message = "Your role does not have permission to scan attendance."

    def has_permission(self, request, view):
        return has_cap(request, CAP_SCAN)
