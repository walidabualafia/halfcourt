"""Interactive local-only configuration. Never accepts credentials on the command line."""
import getpass
import json
import os
from datetime import date
from pathlib import Path
import sys
import warnings
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qs, urlparse

def number(prompt, candidate):
    value = candidate or input(prompt).strip()
    if not value.isascii() or not value.isdecimal() or int(value) < 1:
        raise SystemExit('Expected a positive integer.')
    return int(value)

def main():
    warnings.simplefilter("error", getpass.GetPassWarning)
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise SystemExit("Use a local interactive terminal.")
    raw = input("ESPN My Team URL or numeric league ID: ").strip()
    args = {k.lower(): v[0] for k, v in parse_qs(urlparse(raw).query).items()}
    config = {
        'leagueId': number('League ID: ', raw if raw.isdecimal() else args.get('leagueid')),
        'teamId': number('Your team ID: ', args.get('teamid')),
    }
    today = date.today()
    year = args.get('seasonid') or str(today.year + int(today.month >= 9))
    config['season'] = number('', input(f'Season end year [{year}]: ').strip() or year)
    if not 2018 <= config['season'] <= 2100:
        raise SystemExit('Use the four-digit end year, 2018 or later.')
    if input("Private league? [Y/n] ").strip().lower() not in ('n','no'):
        for key in ('SWID','espn_s2'):
            value = getpass.getpass(f'{key} value (hidden): ').strip()
            if not value or len(value)>12000 or any(c in ';,"\\' or not 33 <= ord(c) <= 126 for c in value):
                raise SystemExit('Enter just the cookie value. No changes were made.')
            config[key.lower()] = value
    folder = Path.home()/'.config'/'halfcourt'
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    folder.chmod(0o700)
    path = folder/'espn.json'
    with NamedTemporaryFile(mode='w',dir=folder,delete=False) as temp:
        json.dump(config,temp)
    os.replace(temp.name,path)
    print('Saved ~/.config/halfcourt/espn.json with owner-only access. Restart the server to apply.')

if __name__ == '__main__':
    main()
