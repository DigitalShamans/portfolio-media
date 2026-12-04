"""Migrate public gallery documents and apply reviewed enrichment without reading images."""

import argparse
from collections import defaultdict
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import quote, urlsplit
from uuid import NAMESPACE_URL, UUID, uuid5

from migrate_artwork_platforms import consolidate_record


AUTOMATIC_SOURCES = {'record', 'visual', 'derived'}
GALLERY_FIELDS = {'developer', 'client', 'productionPeriod', 'services', 'engine', 'software', 'platforms',
                  'workPlatforms', 'genre', 'artStyle', 'themes', 'tags', 'contributors', 'externalLinks'}
ARTWORK_FIELDS = {'title', 'project', 'engine', 'platforms', 'artStyle', 'genre',
                  'description', 'caption', 'themes', 'tags', 'width', 'height'}
LIST_FIELDS = {'services', 'engine', 'software', 'platforms', 'workPlatforms', 'genre', 'themes', 'tags'}
IMAGE_SUFFIXES = {'.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'}
SLUG_PATTERN = r'[a-z0-9]+(?:-[a-z0-9]+)*'


def load(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def front_matter(path):
    text = path.read_text(encoding='utf-8-sig')
    parts = text.split('---', 2)
    if len(parts) != 3 or parts[0].strip():
        return {}
    fields = dict(re.findall(r'^(layout|published|gallery_title|gallery_description):[ \t]*(.*)$',
                             parts[1], re.MULTILINE))
    for key, value in fields.items():
        if value.startswith('"'):
            fields[key] = json.loads(value)
        elif value.startswith("'"):
            fields[key] = value[1:-1].replace("''", "'")
    return fields


def validate_identity(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', value) or not UUID(value).int:
        raise ValueError(f'Invalid permanent UUID: {value}')


def members(rows):
    for row in rows:
        names = [row['image']]
        if row.get('compare'):
            names.append(row['compare'])
        names.extend(row.get('additionalImages', []))
        if not isinstance(row.get('artworkIds'), list) or len(row['artworkIds']) != len(names):
            raise ValueError(f'Assign permanent artwork IDs in the gallery before migrating {row["image"]}')
        for identity, name in zip(row['artworkIds'], names, strict=True):
            validate_identity(identity)
            if re.search(r'[\\/\x00-\x1f]', name) or Path(name).suffix.lower() not in IMAGE_SUFFIXES:
                raise ValueError(f'Invalid gallery image filename: {name}')
            yield identity, name


def media_for(slug, filename, delivery, releases, approved, local_sources, tracked):
    name = quote(filename, safe="~!*'()")
    base = f'/galleries/{slug}/'
    if slug in local_sources:
        if filename not in local_sources[slug]:
            raise ValueError(f'Unresolved local public image: {slug}/{filename}')
        return [{'role': 'original', 'url': base + name}]
    if filename not in approved.get(slug, {}):
        raise ValueError(f'Unapproved public gallery image: {slug}/{filename}')
    preview_filename = Path(filename).stem + '.webp'
    if f'galleries/{slug}/1440p/{preview_filename}' not in tracked:
        raise ValueError(f'Unresolved public preview: {slug}/{preview_filename}')
    preview = quote(preview_filename, safe="~!*'()")
    published = {'role': 'preview', 'url': base + '1440p/' + preview}
    if delivery.get('public_mode') == 'site-previews':
        return [published]
    default_slug = delivery.get('original_gallery_slugs', {}).get(slug, slug)
    release_slug = slug if filename in releases.get(slug, {}) else default_slug
    origin = delivery['service_origin'].rstrip('/')
    replacement = releases.get(release_slug, {}).get(filename)
    if replacement:
        if not re.fullmatch(r'[a-f0-9]{40}', replacement):
            raise ValueError(f'Invalid public replacement revision: {slug}/{filename}')
        original = f'{origin}/public-replacements/{release_slug}/{replacement}/{name}'
    else:
        revision = delivery.get('gallery_revisions', {}).get(slug, delivery['revision'])
        if not revision or not re.fullmatch(r'[a-f0-9]{40}', revision) or not re.fullmatch(SLUG_PATTERN, default_slug):
            raise ValueError(f'Invalid public media release: {slug}/{filename}')
        original = f'{origin}/public-media/{revision}/{default_slug}/{name}'
    return [published, {'role': 'original', 'url': original}]


def apply_candidate(record, field, candidate, timestamp):
    value, source = candidate['value'], candidate['source']
    if source not in AUTOMATIC_SOURCES:
        raise ValueError(f'Invalid enrichment source for {field}: {source}')
    origins = record.get('fieldOrigins', {})
    previous_origin = origins.get(field)
    if field in record or field in origins:
        if previous_origin is None:
            record.setdefault('fieldOrigins', {})[field] = {'source': 'manual', 'modifiedAt': timestamp}
        if record.get(field) != value and (previous_origin or {}).get('source') not in AUTOMATIC_SOURCES:
            record.setdefault('proposals', {}).setdefault(field, candidate)
        return
    record[field] = value
    origin = {key: candidate[key] for key in ('source', 'reference') if key in candidate}
    origin['modifiedAt'] = timestamp
    record.setdefault('fieldOrigins', {})[field] = origin


def refresh_media(record, media, timestamp):
    origins = record.get('fieldOrigins', {})
    if not isinstance(origins, dict):
        return
    if 'media' not in record and 'media' not in origins:
        apply_candidate(record, 'media', {'source': 'derived', 'value': media}, timestamp)
        return
    origin = origins.get('media')
    if not isinstance(origin, dict) or origin.get('source') != 'derived':
        return
    existing = record.get('media')
    if isinstance(existing, list):
        by_source = {
            (entry['role'], entry['url']): entry
            for entry in existing
            if isinstance(entry, dict) and isinstance(entry.get('role'), str) and isinstance(entry.get('url'), str)
        }
        media = [by_source.get((entry['role'], entry['url']), entry) for entry in media]
    if media != existing:
        record['media'] = media
        origin['modifiedAt'] = timestamp


def is_https(value):
    if not isinstance(value, str) or re.search(r'[\x00-\x20\\]', value):
        return False
    url = urlsplit(value)
    return url.scheme == 'https' and bool(url.hostname) and url.username is None and url.password is None


def nonempty_text(value):
    return isinstance(value, str) and bool(value.strip())


def valid_field(field, value, *, artwork=False):
    if field in ('width', 'height'):
        return type(value) is int and value > 0
    if field in LIST_FIELDS and not (artwork and field == 'engine'):
        return isinstance(value, list) and all(nonempty_text(item) for item in value)
    if field == 'contributors':
        return isinstance(value, list) and all(
            isinstance(item, dict) and nonempty_text(item.get('name')) and
            ('role' not in item or nonempty_text(item['role'])) for item in value)
    if field == 'externalLinks':
        return isinstance(value, list) and all(
            isinstance(item, dict) and nonempty_text(item.get('label')) and is_https(item.get('url'))
            for item in value)
    return nonempty_text(value)


def apply_review(record, candidate_fields, allowed_fields, timestamp):
    for field, candidate in candidate_fields.items():
        if field not in allowed_fields:
            raise ValueError(f'Field is not eligible for public enrichment: {field}')
        if (not isinstance(candidate, dict) or set(candidate) - {'value', 'source', 'reference'} or
                not isinstance(candidate.get('source'), str) or
                not valid_field(field, candidate.get('value'), artwork=allowed_fields == ARTWORK_FIELDS) or
                ('reference' in candidate and not is_https(candidate['reference']))):
            raise ValueError(f'Invalid enrichment proposal for {field}')
        apply_candidate(record, field, candidate, timestamp)


def apply_gallery_review(document, reviewed, timestamp):
    consolidate_record(document, migrated_catalogue=False, allow_scalar=True)
    candidates = dict(reviewed)
    evidence = {'roles': {}}
    if 'workPlatforms' in candidates:
        # Older reviewed input can still supply explicit platform roles.
        split = {field: candidates.pop(field) for field in ('platforms', 'workPlatforms') if field in candidates}
        proposed = {}
        apply_review(proposed, split, GALLERY_FIELDS, timestamp)
        consolidate_record(proposed, migrated_catalogue=False)
        evidence = proposed['platformEvidence']
        names = {}
        existing = document.get('platforms', []) if 'platforms' not in split else []
        for value in [*(existing or []), *proposed.get('platforms', [])]:
            names.setdefault(value.casefold(), value)
        origin = proposed['fieldOrigins']['platforms']
        candidates['platforms'] = {key: origin[key] for key in ('source', 'reference') if key in origin}
        candidates['platforms']['value'] = list(names.values())

    apply_review(document, candidates, GALLERY_FIELDS, timestamp)
    if 'platforms' in document:
        document.setdefault('platformEvidence', evidence)


def planned_changes(root, review, timestamp):
    delivery = load(root / '_data/gallery_delivery.json')
    if delivery.get('public_mode') != 'site-previews' and not is_https(delivery['service_origin']):
        raise ValueError('Public media service must be an HTTPS URL')
    releases = load(root / '_data/public-webp-releases.json')['releases']
    approvals = load(root / '_data/public-gallery-originals.json')['galleries']
    tracked = set(subprocess.check_output(['git', 'ls-files', '-z'], cwd=root).decode('utf-8').split('\0'))
    local_sources = {
        slug: {path.rsplit('/', 1)[-1] for path in tracked if path.startswith(directory + '/')}
        for slug, directory in delivery.get('local_galleries', {}).items()
    }
    catalogue_path = root / 'artworks.json'
    before_catalogue = catalogue_path.read_bytes() if catalogue_path.is_file() else None
    catalogue = (json.loads(before_catalogue.decode('utf-8-sig')) if before_catalogue is not None
                 else {'schemaVersion': 1, 'artworks': {}})
    if catalogue.get('schemaVersion') != 1:
        raise ValueError('Unsupported artwork catalogue version')
    for identity in catalogue['artworks']:
        validate_identity(identity)

    gallery_review = review.get('galleries', {})
    artwork_review = review.get('artworks', {})
    plans = []
    slugs = set()
    gallery_ids = set()
    media_by_id = defaultdict(list)
    for path in sorted((root / 'galleries').glob('*/gallery.json')):
        relative = path.relative_to(root)
        if relative.as_posix() not in tracked or relative.with_name('index.html').as_posix() not in tracked:
            continue
        page = front_matter(path.with_name('index.html'))
        if page.get('layout') != 'gallery' or page.get('published') == 'false':
            continue
        before = path.read_bytes()
        document = json.loads(before.decode('utf-8-sig'))
        slug = path.parent.name
        slugs.add(slug)
        if isinstance(document, list):
            title = page['gallery_title']
            document = {'schemaVersion': 1, 'galleryId': str(uuid5(NAMESPACE_URL, f'https://digitalshamans.co.uk/galleries/{slug}/')),
                        'slug': slug, 'items': document, 'title': title,
                        'fieldOrigins': {'title': {'source': 'manual', 'modifiedAt': timestamp}}}
            if 'gallery_description' in page:
                document['description'] = page['gallery_description']
                document['fieldOrigins']['description'] = {'source': 'manual', 'modifiedAt': timestamp}
        if (document.get('schemaVersion') != 1 or document.get('slug') != slug or
                not re.fullmatch(SLUG_PATTERN, slug) or not nonempty_text(document.get('title'))):
            raise ValueError(f'Invalid gallery schema or location: {slug}')
        validate_identity(document['galleryId'])
        if document['galleryId'] in gallery_ids:
            raise ValueError(f'Duplicate gallery ID: {document["galleryId"]}')
        gallery_ids.add(document['galleryId'])
        gallery_members = set()
        if not isinstance(document.get('items'), list) or not document['items']:
            raise ValueError(f'Missing gallery items: {slug}')
        for identity, name in members(document['items']):
            if identity in gallery_members:
                raise ValueError(f'Duplicate artwork ID in {slug}: {identity}')
            gallery_members.add(identity)
            for rendition in media_for(slug, name, delivery, releases, approvals, local_sources, tracked):
                if rendition not in media_by_id[identity]:
                    media_by_id[identity].append(rendition)
        apply_gallery_review(document, gallery_review.get(slug, {}), timestamp)
        if document != json.loads(before.decode('utf-8-sig')):
            plans.append((path, before, document))
    if set(gallery_review) - slugs or set(artwork_review) - set(media_by_id):
        raise ValueError('Enrichment refers to galleries or artworks outside the public manifests')

    for identity, media in sorted(media_by_id.items()):
        record = catalogue['artworks'].setdefault(identity, {})
        refresh_media(record, media, timestamp)
        apply_review(record, artwork_review.get(identity, {}), ARTWORK_FIELDS, timestamp)
    if before_catalogue is None or catalogue != json.loads(before_catalogue.decode('utf-8-sig')):
        plans.append((catalogue_path, before_catalogue, catalogue))
    return plans


def commit(plans):
    paths = [(path, before) for path, before, _ in plans]
    for path, before in paths:
        if (path.read_bytes() if path.is_file() else None) != before:
            raise RuntimeError(f'File changed during planning: {path}')
    for path, before, document in plans:
        handle, temporary = tempfile.mkstemp(prefix=path.name + '.', dir=path.parent)
        try:
            with os.fdopen(handle, 'w', encoding='utf-8', newline='\n') as stream:
                json.dump(document, stream, ensure_ascii=False, indent=2)
                stream.write('\n')
            if (path.read_bytes() if path.is_file() else None) != before:
                raise RuntimeError(f'File changed during migration: {path}')
            os.replace(temporary, path)
        finally:
            Path(temporary).unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument('--reviewed', type=Path, help='Optional public enrichment proposals keyed by gallery slug or artwork UUID')
    parser.add_argument('--write', action='store_true', help='Apply the proposed changes to this checkout')
    args = parser.parse_args()
    review = load(args.reviewed) if args.reviewed else {}
    if set(review) - {'galleries', 'artworks'}:
        parser.error('Reviewed input must contain galleries or artworks')
    now = datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')
    changes = planned_changes(args.repo, review, now)
    for changed, _, _ in changes:
        print(changed.relative_to(args.repo))
    if args.write:
        commit(changes)
    print(f'{len(changes)} files {"updated" if args.write else "proposed"}.')
