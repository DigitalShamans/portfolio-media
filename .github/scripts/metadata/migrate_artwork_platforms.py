"""Consolidate the legacy artwork platform lists in a public catalogue."""

import argparse
from copy import deepcopy
import json
from pathlib import Path

FIELDS = {'release': 'platforms', 'work': 'workPlatforms'}
AUTOMATIC_SOURCES = {'record', 'visual', 'derived'}
MISSING = object()


def source(origin):
    value = origin.get('source') if isinstance(origin, dict) else None
    return value if isinstance(value, str) else None


def consolidate_record(record, *, migrated_catalogue, allow_scalar=False):
    origins = record.get('fieldOrigins', {})
    proposals = record.get('proposals', {})
    if not isinstance(origins, dict) or not isinstance(proposals, dict):
        raise ValueError('fieldOrigins and proposals must be objects')
    legacy = any('workPlatforms' in values for values in (record, origins, proposals))
    if 'platformEvidence' in record:
        if legacy:
            raise ValueError('platformEvidence and legacy workPlatforms are both present')
        return False
    if not legacy and (migrated_catalogue or not any('platforms' in values for values in (record, origins, proposals))):
        return False

    evidence = {'roles': {}}
    spelling = {}
    present = []
    for role, field in FIELDS.items():
        value = record.get(field, MISSING)
        if value is not MISSING or field in origins:
            present.append(field)
        if field in origins:
            evidence[f'{role}Origin'] = deepcopy(origins[field])
        if value is MISSING or value is None:
            continue
        if allow_scalar and isinstance(value, str):
            value = [term.strip() for term in value.split(',') if term.strip()]
        if not isinstance(value, list) or not all(isinstance(item, str) and item.strip() for item in value):
            raise ValueError(f'{field} must be a list of non-empty strings')
        for item in value:
            name = spelling.setdefault(item.casefold(), item)
            roles = evidence['roles'].setdefault(name, [])
            if role not in roles:
                roles.append(role)

    for role, field in FIELDS.items():
        original = record.get(field, MISSING)
        reconstructed = [name for name, roles in evidence['roles'].items() if role in roles]
        if original is not MISSING and (not reconstructed or original != reconstructed):
            evidence[f'{role}Values'] = deepcopy(original)

    archived = {field: deepcopy(proposals[field]) for field in FIELDS.values() if field in proposals}
    if archived:
        evidence['proposals'] = archived
        for field in archived:
            del proposals[field]

    # A consolidation cannot weaken protection on a manual or undocumented input.
    manual = [field for field in present if source(origins.get(field)) == 'manual']
    unknown = [field for field in present if source(origins.get(field)) not in AUTOMATIC_SOURCES]
    owner = next(iter(manual or unknown or present), None)
    consolidated_origin = origins.get(owner, MISSING)
    if evidence['roles']:
        record['platforms'] = list(evidence['roles'])
    elif record.get(owner) == []:
        record['platforms'] = []
    else:
        record.pop('platforms', None)
    record.pop('workPlatforms', None)

    if consolidated_origin is MISSING:
        origins.pop('platforms', None)
    else:
        origins['platforms'] = deepcopy(consolidated_origin)
    origins.pop('workPlatforms', None)
    record['platformEvidence'] = evidence
    return True


def consolidate(document):
    catalogue = deepcopy(document)
    if catalogue.get('schemaVersion') != 1 or not isinstance(catalogue.get('artworks'), dict):
        raise ValueError('Unsupported artwork catalogue')
    records = catalogue['artworks']
    migrated = any(
        isinstance(evidence, dict) and isinstance(evidence.get('roles'), dict)
        for record in records.values() if (evidence := record.get('platformEvidence')) is not None
    )
    converted = set()
    for identity, record in records.items():
        try:
            if consolidate_record(record, migrated_catalogue=migrated):
                converted.add(identity)
        except ValueError as error:
            raise ValueError(f'{identity}: {error}') from error
    return catalogue, converted


if __name__ == '__main__':
    from migrate import commit

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('catalogue', type=Path)
    parser.add_argument('--write', action='store_true', help='Apply the proposed changes')
    args = parser.parse_args()
    before = args.catalogue.read_bytes()
    result, changed = consolidate(json.loads(before))
    if args.write and changed:
        commit([(args.catalogue, before, result)])
    print(f'{len(changed)} artwork records {"updated" if args.write else "proposed"}.')
