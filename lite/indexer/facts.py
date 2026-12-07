#!/usr/bin/env python3
"""jobkit lite - the eligibility facts of each posting.
The index does not carry posting text, so the daily job reads the few facts the page needs to skip a posting a
person cannot get, and stores only those: years of experience asked for, the lowest degree asked for, and whether
the text mentions a security clearance, U.S. citizenship / export rules, or no visa sponsorship.
These are plain pattern rules. They miss things and they misread things; the page says so, shows every skip with
its reason, and lets the person switch each rule off. Standard library only."""
import re

YEARS = re.compile(r"(?<![\d.$,])(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|—|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b", re.I)
YEARS_CTX = re.compile(r"experience|background|track record|working (?:in|with|on|as)|in (?:a|an|the) (?:similar|related)|industry|professional", re.I)
SENT = re.compile(r"(?<=[.;:!?])\s+|\s+[•·*]\s+")
PREF = re.compile(r"prefer|\bplus\b|desir|nice[- ]to[- ]have|bonus|ideal|advantage|a strong asset", re.I)
DEG = [(3, re.compile(r"\bph\.?\s?d\b|\bdoctorate\b|\bdoctoral degree\b", re.I)),
       (2, re.compile(r"\bmaster(?:'|’)?s?\b(?! (?:data|plan|schedule|record|service|file|list|agreement))|\bM\.?S\.?c?\.? (?:degree|in )|\bMBA\b|\bM\.?Eng\b|\bgraduate degree\b|\badvanced degree\b", re.I)),
       (1, re.compile(r"\bbachelor(?:'|’)?s?\b|\bB\.?S\.?c?\.? (?:degree|in )|\bB\.?A\.? (?:degree|in )|\bBS/MS\b|\bBA/BS\b|\bBS/BA\b|\bundergraduate degree\b|\bcollege degree\b|\buniversity degree\b|\b(?:4|four)[- ]year degree\b", re.I))]
# bare "BS" / "MS" count only inside a sentence that is clearly about degrees ("BS, MS or PhD in engineering"; not "MS Office")
BARE = [(2, re.compile(r"\b(?:MS|M\.S\.|MSc|MEng|MA|M\.A\.)(?![\w-])(?! (?:Office|Excel|Word|Teams|Project|Windows|SQL|Access|Dynamics|365))")),
        (1, re.compile(r"\b(?:BS|B\.S\.|BSc|BEng|BA|B\.A\.)(?![\w-])"))]
DEG_CTX = re.compile(r"degree|ph\.?\s?d|doctorate|related field|engineering|science|mathematics|physics|chemistry|discipline", re.I)
EQUIV = re.compile(r"equivalent|or (?:related|relevant|comparable) (?:work |practical |professional )?experience|in lieu", re.I)
CLEAR = re.compile(r"security clearance|\bTS/SCI\b|top secret|secret clearance|\bDoD clearance\b|\bDOE Q\b|Q clearance|public trust clearance", re.I)
CITIZEN = re.compile(r"U\.?S\.? citizen|United States citizen|\bU\.?S\.? persons?\b|\bITAR\b|export control(?:led)? (?:laws|regulations|requirements)|citizenship (?:is )?required", re.I)
NOSPON = re.compile(r"(?:not|unable to|cannot|can ?not|can't|won't|will not|doesn't|does not|no)\b[^.;]{0,50}\bsponsor|without\b[^.;]{0,30}\bsponsorship|sponsorship is not (?:available|offered|provided)", re.I)

F_CLEAR, F_CITIZEN, F_NOSPON, F_DEG_EQUIV = 1, 2, 4, 8

def years(text):
    """(lowest, highest) number of years of experience the text asks for; (0, 0) when it names none.
    A number counts only when a word like 'experience' is close by, so 'founded 20 years ago' is not a requirement."""
    lows = []
    for m in YEARS.finditer(text):
        n = int(m.group(1))
        if 1 <= n <= 20 and YEARS_CTX.search(text[max(0, m.start() - 60):m.end() + 70]): lows.append(n)
    return (min(lows), max(lows)) if lows else (0, 0)

def degree(text):
    """(level, equivalent_ok). level = the LOWEST degree named in a sentence that is not marked 'preferred':
    0 none named, 1 bachelor's, 2 master's, 3 doctorate. 'BS, MS or PhD' is therefore 1."""
    best = 0; equiv = False
    for s in SENT.split(text):
        found = [lv for lv, rx in DEG if rx.search(s)]
        if DEG_CTX.search(s): found += [lv for lv, rx in BARE if rx.search(s)]
        if not found: continue
        if EQUIV.search(s): equiv = True
        if PREF.search(s): continue
        lv = min(found); best = lv if best == 0 else min(best, lv)
    return best, equiv

def facts(text):
    """One posting -> (years_low, years_high, degree_level, flags)."""
    text = text or ""
    lo, hi = years(text); lv, eq = degree(text)
    fl = (F_CLEAR if CLEAR.search(text) else 0) | (F_CITIZEN if CITIZEN.search(text) else 0) \
       | (F_NOSPON if NOSPON.search(text) else 0) | (F_DEG_EQUIV if eq else 0)
    return lo, hi, lv, fl
