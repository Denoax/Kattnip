"""Build-time policy for static links. Keep the reviewed evidence private."""
import re

# Release owner sets these only after verifying the free public listing, publisher
# and installed runtime. Update alongside VERSION and the signed-off evidence.
VERIFIED_ITEM = None
VERIFIED_VERSION = None

def links(version, kit, request, *, item=VERIFIED_ITEM, tested=VERIFIED_VERSION):
    result = {'kit': kit}
    if item is not None:
        if tested != version or not isinstance(item,str) or not re.fullmatch(
                r'[A-Za-z0-9][A-Za-z0-9-]*\.kattis-engine', item):
            raise ValueError('Unverified Marketplace identity or version')
        result['market'] = 'https://marketplace.visualstudio.com/items?itemName=' + item
    elif tested is not None:
        raise ValueError('No reviewed publisher identity')
    if request is not None:
        if request == {}:
            return {}
        if request != result:
            raise ValueError('Unapproved download destination')
    return result
