"""Run from any working directory. All stored times are Beijing local time."""
import argparse
from datetime import datetime, timedelta, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data/offers.json'
DOMAINS = json.loads((ROOT / 'scripts/domains.json').read_text())
CATEGORIES = ('ChatGPT / OpenAI', 'Claude / Anthropic', 'Google / Gemini', 'DeepSeek',
              '国内 AI 大厂', '免费 API / 算力', '开发工具', '其他')
CLOCK = '%Y-%m-%d %H:%M'
TEXT = 'id title verdict plain_use vendor category auto_renew region_limit account_requirement official_url source_url source_author evidence'.split()


def now_bj():
    return datetime.now(timezone(timedelta(hours=8))).strftime(CLOCK)


def valid_url(url):
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.netloc != parsed.hostname:
        raise ValueError('Expected HTTPS hostname')
    return parsed.hostname


def validate(rows, now):
    seen = set()
    if not isinstance(rows, list) or not rows:
        raise ValueError('Expected a nonempty list')
    for row in rows:
        for key in TEXT:
            if not isinstance(row[key], str) or not row[key].strip():
                raise ValueError(key)
        key = row['id']
        if not re.fullmatch('[a-z0-9-]+', key) or key in seen:
            raise ValueError(key)
        seen.add(key)
        if valid_url(row['official_url']) != DOMAINS.get(key):
            raise ValueError('Unapproved official domain: ' + key)
        valid_url(row['source_url'])
        if row['category'] not in CATEGORIES or row['status'] not in ('active', 'expired'):
            raise ValueError(key)
        if row['verdict'] not in ('worth', 'caution', 'not_worth', 'unverified'):
            raise ValueError('verdict')
        if row['need_card'] is not None and type(row['need_card']) is not bool:
            raise ValueError('need_card')
        if row['verdict'] == 'worth' and (row['need_card'] is None or any(
                '待核实' in row[field] for field in TEXT)):
            raise ValueError('Incomplete verification')
        for field in ('original_claim', 'card_note'):
            if field == 'card_note' and field not in row:
                continue
            if row[field] is not None and not isinstance(row[field], str):
                raise ValueError(field)
        for field in ('published_date_bj', 'verified_at_bj', 'official_url_checked_at', 'deadline_bj'):
            value = row[field]
            if field == 'deadline_bj' and value is None:
                continue
            fmt = '%Y-%m-%d' if field == 'published_date_bj' else CLOCK
            if datetime.strptime(value, fmt).strftime(fmt) != value:
                raise ValueError(field)
            if field != 'deadline_bj' and value > now:
                raise ValueError('Future timestamp: ' + field)
        if row['deadline_bj']:
            row['status'] = 'expired' if row['deadline_bj'] <= now else 'active'
    return rows


def check_official(row):
    import requests
    from bs4 import BeautifulSoup
    response = requests.get(row['official_url'], timeout=20, allow_redirects=False)
    if response.status_code != 200 or response.headers.get('Content-Type', '').split(';')[0] not in ('text/html', 'text/markdown'):
        raise ValueError('Review official page: ' + row['id'])
    page = BeautifulSoup(response.content, 'html.parser')
    visible = ' '.join(' '.join(page.stripped_strings).split())
    if row['evidence'] not in visible:
        raise ValueError('Evidence changed: ' + row['id'])
    row['official_url_checked_at'] = now_bj()
    print(row['id'], response.status_code, row['evidence'])


def save(path, rows):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode='w') as out:
        json.dump(rows, out, ensure_ascii=False, indent=2)
        out.write('\n')
    os.chmod(out.name, 0o644)
    os.replace(out.name, path)


def run(action, incoming):
    if action == 'collect':
        config = json.loads((ROOT / 'scripts/collection.json').read_text())
        for author in config['authors']:
            for term in config['keywords']:
                print(json.dumps(dict(author=author, query=term), ensure_ascii=False))
        return
    now = now_bj()
    rows = validate(json.loads(DATA.read_text()), now)
    if incoming:
        updates = validate(json.loads(Path(incoming).read_text()), now)
        indexed = {row['id']: row for row in rows}
        indexed.update({row['id']: row for row in updates})
        rows = list(indexed.values())
    if action in ('import', 'check'):
        for row in rows:
            check_official(row)
        if action == 'import':
            save(DATA, rows)
    else:
        dist = ROOT / 'dist'
        shutil.copytree(ROOT / 'public', dist, dirs_exist_ok=True)
        save(dist / 'offers.json', rows)
    print(action, len(rows), 'OK', now_bj())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=('build', 'import', 'check', 'collect'))
    parser.add_argument('incoming', nargs='?')
    args = parser.parse_args()
    if args.incoming and args.action != 'import':
        parser.error('Only import accepts an input file')
    with open(__file__, 'rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        run(args.action, args.incoming)
