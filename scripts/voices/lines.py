"""
The bark lines both voice builders record, read from src/city/barkLines.ts:

  LINES       Roman line -> Devanagari, all of them, as a man says them
              (the Devanagari is what Piper reads, so it is phonemised as Hindi).
  WOMEN       the same for the female voices: without what only men say (MEN_ONLY, SCRIPTED),
              and with the women's forms that differ from the man's wording ("main dekhti hoon",
              and "dikhati hai" to another woman), made with the FEM_SPEAKER / FEM_LISTENER rules
              Barks.feminine() applies in the game.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_src = (ROOT / 'src/city/Barks.ts').read_text()
_table = (ROOT / 'src/city/barkLines.ts').read_text()
_q = r"'((?:[^'\\]|\\.)*)'"


def _un(s: str) -> str:
    return s.replace("\\'", "'")


def _pairs(text: str):
    return {_un(r): _un(d) for r, d in re.findall(r"\[" + _q + r", " + _q + r"\]", text)}


def _read():
    """(all the lines, those only men say)"""
    body = _table[_table.index('export const LINES'):]
    body, scripted = body.split('export const SCRIPTED')
    men_only = re.findall(_q, re.search(r'MEN_ONLY[^=]*= \[(.*?)\]', _table)[1])
    lines, men = {}, _pairs(scripted)
    for event, block in re.findall(r'^    (\w+): \[\n(.*?)^    \],$', body, re.M | re.S):
        found = _pairs(block)
        if len(found) != len(block.strip().splitlines()):
            sys.exit(f'cannot read every line of {event}')
        lines.update(found)
        if event in men_only:
            men.update(found)
    return {**lines, **men}, men


def _rules(name: str):
    block = _src[_src.index(f'const {name}'):]
    block = block[: block.index('\n];')]
    out = []
    for pat, rep in re.findall(r"\[/(.+?)/g,\s*" + _q + r"\]", block):
        # JS \b and \w are ASCII-only, as with re.ASCII; '$1' becomes '\g<1>'.
        out.append((re.compile(pat, re.ASCII), re.sub(r'\$(\d)', r'\\g<\1>', _un(rep))))
    if not out:
        sys.exit(f'no rules read from {name}')
    return out


LINES, _men = _read()
_SPEAKER = _rules('FEM_SPEAKER')
_LISTENER = _rules('FEM_LISTENER')


def feminine(line: str, hindi: str, to_her: bool):
    for pat, rep in _SPEAKER + (_LISTENER if to_her else []):
        line = pat.sub(rep, line)
        hindi = pat.sub(rep, hindi)
    return line, hindi


WOMEN = {r: d for r, d in LINES.items() if r not in _men}
for _r, _d in list(WOMEN.items()):
    for _to_her in (False, True):
        fr, fd = feminine(_r, _d, _to_her)
        if (fr, fd) == (_r, _d):
            continue
        if fr == _r or fd == _d:
            # The Roman and Devanagari rules must change a line together, or the clip says the other form.
            sys.exit(f'feminine rules change only one script of: {_r!r} / {_d!r} -> {fr!r} / {fd!r}')
        WOMEN[fr] = fd
