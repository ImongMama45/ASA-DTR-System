import time
import cloudinary
import cloudinary.uploader

from django.core.exceptions import ValidationError
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework import status

from .models import SystemSettings

# ── Process-level cache (60s TTL, per-worker) ─────────────────────────────
_settings_cache = {'data': None, 'fetched_at': None}
SETTINGS_CACHE_TTL = 60  # seconds


def get_cached_settings():
    now = time.time()
    if (
        _settings_cache['data'] is None
        or _settings_cache['fetched_at'] is None
        or (now - _settings_cache['fetched_at']) > SETTINGS_CACHE_TTL
    ):
        _settings_cache['data'] = SystemSettings.load()
        _settings_cache['fetched_at'] = now
    return _settings_cache['data']


def invalidate_settings_cache():
    _settings_cache['data'] = None
    _settings_cache['fetched_at'] = None


def _caps(user):
    # Same rule the server enforces (permissions.user_caps), so what the app
    # shows a user always matches what the API lets them do.
    from .permissions import user_caps
    try:
        return sorted(user_caps(user))
    except Exception:
        return []


def _has_cap(user, cap):
    return cap in _caps(user)


def _settings_to_full_dict(s):
    return {
        'logo_left_url': s.logo_left_url,
        'logo_left_public_id': s.logo_left_public_id,
        'logo_right_url': s.logo_right_url,
        'logo_right_public_id': s.logo_right_public_id,
        'offices': s.offices,
        'role_capabilities': s.role_capabilities,
        'late_threshold_am': s.late_threshold_am.strftime('%H:%M') if s.late_threshold_am else '08:00',
        'late_threshold_pm': s.late_threshold_pm.strftime('%H:%M') if s.late_threshold_pm else '13:00',
        'default_daily_target_hours': s.default_daily_target_hours,
        'generator_fix_hours_min': s.generator_fix_hours_min,
        'generator_fix_hours_max': s.generator_fix_hours_max,
        'verifier_name': s.verifier_name,
        'verifier_position': s.verifier_position,
    }


def _settings_to_public_dict(s):
    return {
        'offices': s.offices,
        'late_threshold_am': s.late_threshold_am.strftime('%H:%M') if s.late_threshold_am else '08:00',
        'late_threshold_pm': s.late_threshold_pm.strftime('%H:%M') if s.late_threshold_pm else '13:00',
        'default_daily_target_hours': s.default_daily_target_hours,
        'generator_fix_hours_min': s.generator_fix_hours_min,
        'generator_fix_hours_max': s.generator_fix_hours_max,
        'verifier_name': s.verifier_name,
        'verifier_position': s.verifier_position,
    }


def _build_available_roles(role_capabilities):
    return [
        {'name': role, 'is_protected': data.get('is_protected', False)}
        for role, data in role_capabilities.items()
    ]


@api_view(['GET', 'PATCH'])
@permission_classes([IsAuthenticated])
def system_settings_view(request):
    if request.method == 'GET':
        return _get_settings(request)
    return _patch_settings(request)


def _get_settings(request):
    user = request.user
    s = get_cached_settings()
    caps = _caps(user)

    if 'can_access_system_settings' in caps:
        data = {'my_capabilities': caps, **_settings_to_full_dict(s)}
    elif 'can_view_users' in caps:
        data = {
            'my_capabilities': caps,
            'available_roles': _build_available_roles(s.role_capabilities),
            **_settings_to_public_dict(s),
        }
    else:
        data = {'my_capabilities': caps, **_settings_to_public_dict(s)}

    return Response(data)


def _patch_settings(request):
    user = request.user
    if not _has_cap(user, 'can_access_system_settings'):
        return Response({'error': 'System Admin access required.'}, status=status.HTTP_403_FORBIDDEN)

    s = SystemSettings.load()
    data = request.data
    new_caps = data.get('role_capabilities')

    if new_caps is not None:
        if not isinstance(new_caps, dict):
            return Response({'error': 'role_capabilities must be a JSON object.'}, status=status.HTTP_400_BAD_REQUEST)

        if not any(
            'can_access_system_settings' in v.get('capabilities', [])
            for v in new_caps.values()
        ):
            return Response(
                {'error': 'At least one role must retain System Settings access (can_access_system_settings).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        existing_caps = s.role_capabilities or {}
        for role, role_data in existing_caps.items():
            if role_data.get('is_protected'):
                incoming = new_caps.get(role)
                if incoming is None:
                    return Response({'error': f'Protected role "{role}" cannot be deleted.'}, status=status.HTTP_400_BAD_REQUEST)
                if not incoming.get('is_protected', False):
                    return Response({'error': f'Protected role "{role}" cannot have its is_protected flag removed.'}, status=status.HTTP_400_BAD_REQUEST)

        s.role_capabilities = new_caps

    ALLOWED_FIELDS = {
        'offices', 'late_threshold_am', 'late_threshold_pm',
        'default_daily_target_hours', 'generator_fix_hours_min', 'generator_fix_hours_max',
        'logo_left_url', 'logo_left_public_id', 'logo_right_url', 'logo_right_public_id',
        'verifier_name', 'verifier_position',
    }
    TYPED_FIELDS = {
        'late_threshold_am': 'Morning late time',
        'late_threshold_pm': 'Afternoon late time',
        'default_daily_target_hours': 'Daily target hours',
        'generator_fix_hours_min': 'Minimum fix hours',
        'generator_fix_hours_max': 'Maximum fix hours',
    }
    update_fields = ['role_capabilities'] if new_caps is not None else []
    for field in ALLOWED_FIELDS:
        if field in data:
            value = data[field]
            if field in TYPED_FIELDS:
                # Turns "08:15" into a real time and rejects blanks and bad values
                try:
                    value = SystemSettings._meta.get_field(field).clean(value, s)
                except ValidationError as e:
                    return Response(
                        {'error': f'{TYPED_FIELDS[field]}: {" ".join(e.messages)}'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            setattr(s, field, value)
            update_fields.append(field)

    if not update_fields:
        return Response({'detail': 'No changes provided.'}, status=status.HTTP_200_OK)

    s.save(update_fields=update_fields)
    invalidate_settings_cache()
    return Response({'detail': 'Settings updated.', **_settings_to_full_dict(s)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def system_settings_logo_upload(request):
    if not _has_cap(request.user, 'can_access_system_settings'):
        return Response({'error': 'System Admin access required.'}, status=status.HTTP_403_FORBIDDEN)

    side = request.data.get('side')
    if side not in ('left', 'right'):
        return Response({'error': 'side must be "left" or "right".'}, status=status.HTTP_400_BAD_REQUEST)

    file = request.FILES.get('file')
    if not file:
        return Response({'error': 'No file provided.'}, status=status.HTTP_400_BAD_REQUEST)

    s = SystemSettings.load()
    old_public_id = getattr(s, f'logo_{side}_public_id')
    if old_public_id:
        try:
            cloudinary.uploader.destroy(old_public_id)
        except Exception:
            pass

    result = cloudinary.uploader.upload(file, folder='dtr_logos', resource_type='image')
    url = result.get('secure_url')
    public_id = result.get('public_id')

    setattr(s, f'logo_{side}_url', url)
    setattr(s, f'logo_{side}_public_id', public_id)
    s.save(update_fields=[f'logo_{side}_url', f'logo_{side}_public_id'])
    invalidate_settings_cache()

    return Response({'url': url, 'public_id': public_id})

@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def system_settings_logo_delete(request):
    if not _has_cap(request.user, 'can_access_system_settings'):
        return Response({'error': 'System Admin access required.'}, status=status.HTTP_403_FORBIDDEN)
    
    side = request.query_params.get('side')
    if side not in ('left', 'right'):
        return Response({'error': 'side must be "left" or "right".'}, status=status.HTTP_400_BAD_REQUEST)
        
    s = SystemSettings.load()
    old_public_id = getattr(s, f'logo_{side}_public_id')
    if old_public_id:
        try:
            cloudinary.uploader.destroy(old_public_id)
        except Exception:
            pass
            
    setattr(s, f'logo_{side}_url', '')
    setattr(s, f'logo_{side}_public_id', '')
    s.save(update_fields=[f'logo_{side}_url', f'logo_{side}_public_id'])
    invalidate_settings_cache()
    
    return Response({'detail': f'{side} logo removed.', **_settings_to_full_dict(s)})
