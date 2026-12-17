#!/usr/bin/env python3
"""Validate this B5 skill collection's structure; not gameplay correctness."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote

NAMES = (
    'b5-implementation-lead', 'b5-rules-adjudicator', 'b5-ruleset-architect',
    'b5-engine-engineer', 'b5-card-engineer', 'b5-canvas-ux-designer',
    'b5-performance-engineer', 'b5-multiplayer-engineer',
    'b5-computer-player-engineer', 'b5-game-heuristics', 'b5-validation-engineer',
)


def validate(root, repo_root=None):
    # Links may point into the repository (docs, rule_books) but must exist.
    allowed = (repo_root or root).resolve()
    errors = []
    contracts = set()
    checked = 0
    for name in NAMES:
        directory = root / name
        skill = directory / 'SKILL.md'
        if not skill.is_file():
            errors.append(f'{name}: missing SKILL.md')
            continue
        data = skill.read_text(encoding='utf-8')
        sections = data.split('---', 2)
        fields = {}
        if len(sections) != 3 or sections[0].strip():
            errors.append(f'{name}: invalid frontmatter boundaries')
            continue
        for line in sections[1].strip().splitlines():
            if ':' not in line:
                errors.append(f'{name}: invalid frontmatter field')
                continue
            key, value = line.split(':', 1)
            key, value = key.strip(), value.strip()
            if key in fields:
                errors.append(f'{name}: duplicate frontmatter {key}')
            try:
                fields[key] = json.loads(value) if value.startswith('"') else value
            except json.JSONDecodeError:
                errors.append(f'{name}: invalid quoted field {key}')
        if set(fields) != {'name', 'description'}:
            errors.append(f'{name}: expected name and description only')
        if fields.get('name') != name or not re.fullmatch(r'[a-z0-9-]{1,64}', name):
            errors.append(f'{name}: name must match skill directory')
        desc = fields.get('description')
        if not isinstance(desc, str) or not 20 <= len(desc) <= 1024:
            errors.append(f'{name}: invalid description length/type')
        if len(sections[2].splitlines()) >= 500:
            errors.append(f'{name}: skill body too large')
        if re.search(r'\bTODO\b|\[INSERT|\[TODO', data):
            errors.append(f'{name}: unfinished initializer content')
        contract = directory / 'references/project-contract.md'
        if not contract.is_file():
            errors.append(f'{name}: missing project contract')
        else:
            contracts.add(hashlib.sha256(contract.read_bytes()).hexdigest())
        for file in directory.rglob('*'):
            if file.is_symlink():
                errors.append(f'{name}: symlink not supported: {file.name}')
                continue
            if not file.is_file():
                continue
            checked += 1
            if file.suffix not in {'.md', '.mdc', '.py', '.yaml', '.json'}:
                errors.append(f'{name}: unexpected file {file.name}')
                continue
            text = file.read_text(encoding='utf-8')
            if '\x00' in text or '\ufffd' in text:
                errors.append(f'{name}: invalid text in {file.name}')
            if file.suffix == '.json':
                try:
                    json.loads(text)
                except json.JSONDecodeError:
                    errors.append(f'{name}: invalid JSON in {file.name}')
            if file.suffix == '.py':
                try:
                    compile(text, str(file), 'exec')
                except SyntaxError:
                    errors.append(f'{name}: invalid Python in {file.name}')
            if file.suffix not in {'.md', '.mdc'}:
                continue
            fences = re.findall(r'^```', text, re.MULTILINE)
            if len(fences) % 2:
                errors.append(f'{name}: unclosed fence in {file.name}')
            for target in re.findall(r'\[[^\]]+\]\(([^)\s]+)\)', text):
                if re.match(r'^[a-zA-Z][a-zA-Z0-9+.-]*:', target) or target.startswith('#'):
                    continue
                path = (file.parent / unquote(target.split('#', 1)[0])).resolve()
                if not path.is_relative_to(allowed):
                    errors.append(f'{name}: reference outside repository {target}')
                elif not path.is_file():
                    errors.append(f'{name}: missing reference {target} in {file.name}')
    if len(contracts) != 1:
        errors.append('Project-contract copies disagree or are absent')
    baseline = root / 'b5-implementation-lead/references/specification-baseline.md'
    if not baseline.is_file():
        errors.append('Missing specification baseline')
    return {'ok': not errors, 'skills': len(NAMES), 'filesChecked': checked,
            'errors': errors, 'scope': 'Structure and references only; not skill activation or game correctness.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--skills-root', type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument('--repo-root', type=Path, default=None,
                        help='Directory that in-repo links may target (default: two levels above the skills root).')
    args = parser.parse_args()
    repo_root = args.repo_root or args.skills_root.resolve().parents[1]
    try:
        result = validate(args.skills_root, repo_root)
    except (OSError, UnicodeError) as exc:
        result = {'ok': False, 'errors': [str(exc)]}
    print(json.dumps(result, indent=2))
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
