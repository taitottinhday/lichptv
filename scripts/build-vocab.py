"""Dựng kho từ cho "Vườn từ" (public/vocab/) từ các bộ dữ liệu mở.

Cách chạy:  python -I -X utf8 scripts/build-vocab.py <thư mục chứa dữ liệu tải về> [tệp ghi các nghĩa cần rà]

Dữ liệu cần có trong thư mục đó (không đưa vào git):
  cefrj-vocabulary-profile-1.5.csv, octanove-vocabulary-profile-c1c2-1.0.csv
      https://github.com/openlanguageprofiles/olp-en-cefrj
  eng_sentences.tsv.bz2, vie_sentences.tsv.bz2, eng-vie_links.tsv.bz2
      https://downloads.tatoeba.org/exports/per_language/
  en_US.txt                    https://github.com/open-dict-data/ipa-dict
  raw-wiktextract-data.jsonl.gz  https://kaikki.org/viwiktionary/rawdata.html
Giấy phép và ghi công: public/vocab/ATTRIBUTION.md.
"""
import bz2
import collections
import csv
import gzip
import json
import math
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'vocab'
LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
# Từ chức năng (the, of, and...) không đem làm thẻ học; vẫn tra được qua câu ví dụ.
SKIP_POS = {'determiner', 'preposition', 'conjunction', 'pronoun', 'infinitive-to'}
# Ai học cũng biết sẵn: để cuối trình độ.
TOO_BASIC = set('be have do get go come make take see know think say tell want like need can could will would shall should may might must not very there here how why when where out up in on all so now too just only yes no more most some any than then'.split())
POS_WIKT = {'noun': ('noun',), 'verb': ('verb',), 'adjective': ('adj',), 'adverb': ('adv',), 'interjection': ('intj',), 'number': ('num', 'noun', 'adj'),
            'modal auxiliary': ('verb',), 'be-verb': ('verb',), 'do-verb': ('verb',), 'have-verb': ('verb',), 'vern': ('verb',)}
POS_SHORT = {'noun': 'n', 'verb': 'v', 'adjective': 'adj', 'adverb': 'adv', 'interjection': 'thán từ', 'number': 'số',
             'modal auxiliary': 'modal', 'be-verb': 'v', 'do-verb': 'v', 'have-verb': 'v', 'vern': 'v'}
TOPICS = {
    'food': ('Ăn uống', '🍜', ('Food and drink',)),
    'travel': ('Du lịch & đi lại', '✈️', ('Travel', 'Travel and services vocab', 'Ways of travelling', 'Places', 'Holidays')),
    'home': ('Nhà cửa', '🏡', ('House and home, environment', 'Objects and rooms')),
    'shopping': ('Mua sắm & quần áo', '🛍️', ('Shopping', 'Clothes', 'Things in the town, shops and shopping')),
    'health': ('Sức khỏe cơ thể', '🩺', ('Health and body care',)),
    'work': ('Công việc & học hành', '💼', ('Work and Jobs', 'Education')),
    'people': ('Con người & gia đình', '💞', ('Relations with other people', 'Family life', 'Personal identification', 'Personal information')),
    'fun': ('Giải trí', '🎬', ('Free time, entertainment', 'Hobbies and pastimes', 'Leisure activities', 'Media', 'Books and literature')),
}
# Câu ví dụ cho một app tình cảm: bỏ câu bạo lực, tục, nhạy cảm và câu xưng "mày/tao".
BLOCK_EN = re.compile(r"\b(sex\w*|rape\w*|suicid\w*|murder\w*|kill\w*|naked|nude|penis|vagina|prostitut\w*|whore|bitch|damn|hell|fuck\w*|shit\w*|drunk|cocaine|heroin|gun|shot|blood|corpse|abortion|hitler|nazi)\b", re.I)
BLOCK_VI = re.compile(r"(?<!\w)(mày|tao|đéo|đĩ|chết tiệt|khốn|giết|tự tử|cưỡng)(?!\w)", re.I)
CLASSIFIERS = ('nhà', 'sự', 'cái', 'con', 'người', 'việc', 'cuộc', 'lòng', 'tính', 'độ', 'một', 'những', 'bị', 'được', 'làm cho', 'làm', 'cho', 'đáng', 'có', 'quả', 'chiếc', 'bức', 'tấm', 'bản', 'vị', 'kẻ', 'niềm', 'nỗi', 'trạng thái', 'đồ', 'vật')
IRREGULAR = {
    'be': 'am is are was were been being', 'have': 'has had having', 'do': 'does did done doing', 'go': 'goes went gone going', 'get': 'got gotten getting', 'make': 'made making',
    'take': 'took taken taking', 'come': 'came coming', 'see': 'saw seen seeing', 'know': 'knew known', 'give': 'gave given giving', 'find': 'found', 'think': 'thought', 'tell': 'told',
    'say': 'said says', 'leave': 'left', 'feel': 'felt', 'keep': 'kept', 'buy': 'bought', 'bring': 'brought', 'write': 'wrote written writing', 'read': 'reading', 'speak': 'spoke spoken',
    'eat': 'ate eaten', 'drink': 'drank drunk', 'sleep': 'slept', 'run': 'ran running', 'sit': 'sat sitting', 'stand': 'stood', 'meet': 'met', 'pay': 'paid', 'sell': 'sold', 'send': 'sent',
    'build': 'built', 'spend': 'spent', 'lose': 'lost losing', 'win': 'won winning', 'begin': 'began begun beginning', 'swim': 'swam swum swimming', 'sing': 'sang sung', 'ring': 'rang rung',
    'drive': 'drove driven', 'ride': 'rode ridden', 'rise': 'rose risen', 'fly': 'flew flown flies', 'grow': 'grew grown', 'draw': 'drew drawn', 'throw': 'threw thrown', 'wear': 'wore worn',
    'break': 'broke broken', 'choose': 'chose chosen', 'forget': 'forgot forgotten', 'fall': 'fell fallen', 'hold': 'held', 'hear': 'heard', 'understand': 'understood', 'catch': 'caught',
    'teach': 'taught', 'fight': 'fought', 'seek': 'sought', 'lie': 'lay lain lying', 'die': 'died dying', 'child': 'children', 'man': 'men', 'woman': 'women', 'person': 'people',
    'foot': 'feet', 'tooth': 'teeth', 'mouse': 'mice', 'good': 'better best', 'bad': 'worse worst',
}


def forms(word):
    """Các dạng biến đổi thường gặp của một từ, để tìm câu ví dụ."""
    found = {word, word + 's', word + 'es', word + 'ed', word + 'ing'}
    if word.endswith('e'):
        found |= {word + 'd', word[:-1] + 'ing'}
    if len(word) > 2 and word.endswith('y') and word[-2] not in 'aeiou':
        found |= {word[:-1] + 'ies', word[:-1] + 'ied', word[:-1] + 'ier', word[:-1] + 'iest'}
    if len(word) > 2 and word[-1] not in 'aeiouwxy' and word[-2] in 'aeiou' and word[-3] not in 'aeiou':
        found |= {word + word[-1] + 'ed', word + word[-1] + 'ing', word + word[-1] + 'er'}
    found |= set(IRREGULAR.get(word, '').split())
    return found


def read_words(source):
    words = {}
    for name in ('cefrj-vocabulary-profile-1.5.csv', 'octanove-vocabulary-profile-c1c2-1.0.csv'):
        for row in csv.DictReader((source / name).open(encoding='utf-8-sig')):
            head = row['headword'].split('/')[0].strip()
            pos = row['pos'].strip()
            if not re.fullmatch(r"[A-Za-z][A-Za-z'-]*", head) or pos not in POS_SHORT:
                continue
            level = row['CEFR']
            key = (head, pos)
            if key not in words or LEVELS.index(level) < LEVELS.index(words[key]['level']):
                topics = set()
                for column in ('CoreInventory 1', 'CoreInventory 2', 'Threshold'):
                    topics |= {t.strip() for t in (row.get(column) or '').split(';') if t.strip()}
                words[key] = {'level': level, 'topics': topics}
    return words


def read_dictionary(source, wanted):
    entries = collections.defaultdict(list)
    with gzip.open(source / 'raw-wiktextract-data.jsonl.gz', 'rt', encoding='utf-8') as handle:
        for line in handle:
            if '"en"' not in line:
                continue
            item = json.loads(line)
            if item.get('lang_code') == 'en' and item.get('word') in wanted:
                entries[item['word']].append(item)
    return entries


def read_pairs(source):
    def sentences(name, keep=None):
        out = {}
        with bz2.open(source / name, 'rt', encoding='utf-8') as handle:
            for line in handle:
                number, _, text = line.rstrip('\n').split('\t')[:3]
                if keep is None or number in keep:
                    out[number] = text
        return out
    links = collections.defaultdict(list)
    with bz2.open(source / 'eng-vie_links.tsv.bz2', 'rt', encoding='utf-8') as handle:
        for line in handle:
            left, right = line.split()[:2]
            links[left].append(right)
    vietnamese = sentences('vie_sentences.tsv.bz2')
    english = sentences('eng_sentences.tsv.bz2', keep=links)
    return [(english[a], vietnamese[b]) for a, ids in links.items() if a in english for b in ids if b in vietnamese]


def read_ipa(source):
    table = {}
    for line in (source / 'en_US.txt').read_text(encoding='utf-8').splitlines():
        word, _, values = line.partition('\t')
        table[word.lower()] = values.split(',')[0].strip()
    return table


def strip_notes(text):
    """Bỏ ghi chú biên soạn viết bằng ngoặc lồng, như "((cũng) strong drink)", và các ngoặc lẻ."""
    opened, notes = [], []
    for i, char in enumerate(text):
        if char == '(':
            if opened:
                opened[-1][1] = True
            opened.append([i, False])
        elif char == ')' and opened:
            start, nested = opened.pop()
            if nested and not opened:
                notes.append((start, i + 1))
    for start, end in reversed(notes):
        text = text[:start] + ' ' + text[end:]
    stray, pending = set(), []
    for i, char in enumerate(text):
        if char == '(':
            pending.append(i)
        elif char == ')':
            if pending:
                pending.pop()
            else:
                stray.add(i)
    stray.update(pending)
    return ''.join(char for i, char in enumerate(text) if i not in stray)


def clean_gloss(text):
    text = re.sub(r'\[\[(?:[^\]|]*\|)?([^\]]*)\]\]', r'\1', text)  # liên kết wiki
    text = re.sub(r'\[[^\]]*\]', ' ', text)  # "[từ thế kỷ XV]"
    text = strip_notes(text)
    text = text.replace('_', ' ').replace('{', '').replace('}', '')
    text = re.sub(r'\(\s+', '(', text)
    text = re.sub(r'\s+\)', ')', text)
    text = re.sub(r'\(\)', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip(' .;,:+&=')
    return text[:1].lower() + text[1:] if text[:2] != text[:2].upper() else text


def shorten(meaning, limit=90):
    """Rút gọn nghĩa quá dài mà không cắt ngang một cặp ngoặc."""
    if len(meaning) <= limit:
        return meaning
    bare = re.sub(r'\s*\([^()]*\)', '', meaning).strip(' ,;.')
    if len(bare) <= limit:
        return bare
    first = re.split(r'[;.]', bare)[0]
    if len(first) > limit:
        first = first[:limit].rsplit(' ', 1)[0]
    return first.strip(' ,;')


def gloss_terms(gloss):
    """Tách một nghĩa thành các cụm để dò trong câu dịch: "Nhà ngân hàng" -> "nhà ngân hàng", "ngân hàng"."""
    bare = re.sub(r'\([^)]*\)', ' ', gloss.lower())
    terms = set()
    for piece in re.split(r'[;,/]| hoặc ', bare):
        piece = re.sub(r'\s+', ' ', piece).strip(' .…!?:"\'')
        if not piece:
            continue
        terms.add(piece)
        for classifier in CLASSIFIERS:
            if piece.startswith(classifier + ' '):
                terms.add(piece[len(classifier) + 1:])
    return {t for t in terms if 1 < len(t) <= 30 and len(t.split()) <= 4}


def has_term(sentence, term):
    return re.search(rf'(?<!\w){re.escape(term)}(?!\w)', sentence) is not None


def pick_sense(candidates, translations, total, base_cache, all_vi):
    """Chọn nghĩa hay gặp nhất trong các câu dịch có chứa từ này; không đủ bằng chứng thì lấy nghĩa đầu "sạch"."""
    best, best_score = None, 0.0
    if translations:
        for index, sense in enumerate(candidates):
            for term in gloss_terms(sense['gloss']):
                hits = sum(1 for sentence in translations if has_term(sentence, term))
                if hits < 2 and not (hits == 1 and len(translations) <= 4 and len(term.split()) >= 2):
                    continue
                if term not in base_cache:
                    base_cache[term] = (sum(1 for sentence in all_vi if has_term(sentence, term)) + 1) / total
                share = hits / len(translations)
                lift = share / base_cache[term]
                if lift < 4:
                    continue
                score = share * math.log(lift) - index * 0.002
                if score > best_score:
                    best, best_score = index, score
    if best is not None:
        return best, True
    for index, sense in enumerate(candidates):
        gloss = sense['gloss']
        if not gloss.startswith('(') and len(gloss) <= 70 and not re.search(r'(từ cổ|từ hiếm|xem |như )', gloss.lower()):
            return index, False
    return 0, False


# Chữ đứng ngay trước, để đoán một từ đang được dùng làm danh từ, động từ hay tính từ.
BEFORE_NOUN = set('a an the my your his her its our their this that these those some any no each every of'.split())
BEFORE_VERB = set("to will would can could should must may might i you we they he she it don't didn't doesn't can't won't couldn't wouldn't shouldn't let's please not never always".split())
BEFORE_ADJECTIVE = set("is are was were be been being am very so too quite really more most less feel feels felt seem seems seemed look looks looked become becomes became a an the it's that's he's she's i'm you're we're they're".split())
# Câu chỉ có tiếng Anh thì không đối chiếu được bản dịch, nên lọc chặt hơn.
BLOCK_ENGLISH_ONLY = re.compile(r"\b(die|died|dies|dead|death|hate\w*|stupid|idiot\w*|war|bomb\w*|drugs?|divorce\w*|cancer)\b", re.I)


def fits_pos(pos, word, tokens, at):
    form, before = tokens[at], tokens[at - 1] if at else ''
    if pos == 'noun':
        return before in BEFORE_NOUN or (form != word and form.endswith('s') and before not in BEFORE_VERB)
    if pos == 'adjective':
        return before in BEFORE_ADJECTIVE
    if pos == 'adverb' or pos == 'interjection' or pos == 'number':
        return form == word
    return before not in BEFORE_NOUN and (before in BEFORE_VERB or form.endswith('ed'))


def add_english_examples(source, lacking, words):
    """Từ nào chưa có câu song ngữ thì lấy câu tiếng Anh của Tatoeba (để trống phần dịch)."""
    kinds = collections.Counter(word for word, _ in words)
    wanted = collections.defaultdict(list)
    for number, (_, word, _) in enumerate(lacking):
        for form in forms(word.lower()):
            wanted[form].append(number)
    best = collections.defaultdict(list)
    with bz2.open(source / 'eng_sentences.tsv.bz2', 'rt', encoding='utf-8') as handle:
        for line in handle:
            key, _, english = line.rstrip('\n').split('\t')[:3]
            if len(english) > 75 or not english[:1].isupper() or english[-1:] not in '.?!' or '"' in english or not english.isascii() or re.search(r'\d', english):
                continue
            tokens = re.findall(r"[a-z']+", english.lower())
            if not 4 <= len(tokens) <= 13:
                continue
            for at, token in enumerate(tokens):
                for number in wanted.get(token, ()):
                    _, word, pos = lacking[number]
                    fits = fits_pos(pos, word.lower(), tokens, at)
                    if not fits and kinds[word] > 1:
                        continue
                    if any(pattern.search(english) and not pattern.search(word) for pattern in (BLOCK_EN, BLOCK_ENGLISH_ONLY)):
                        continue
                    names = sum(1 for t in tokens if t in ('tom', "tom's", 'mary', "mary's"))
                    found = best[number]
                    if any(sentence == english for _, sentence in found):
                        continue
                    found.append(((not fits, names, abs(len(tokens) - 8), len(english), int(key)), english))
                    found.sort()
                    del found[2:]
    for number, found in best.items():
        lacking[number][0]['x'] = [[english, ''] for _, english in found]
    return len(best)


def read_overrides():
    overrides = {}
    path = ROOT / 'scripts' / 'vocab-overrides.txt'
    if path.exists():
        for line in path.read_text(encoding='utf-8').splitlines():
            if line.strip() and not line.startswith('#'):
                word, pos, meaning = [part.strip() for part in line.split('|', 2)]
                overrides[(word, pos)] = meaning
    return overrides


def main():
    source = pathlib.Path(sys.argv[1])
    words = read_words(source)
    dictionary = read_dictionary(source, {word for word, _ in words})
    pairs = read_pairs(source)
    ipa = read_ipa(source)
    overrides = read_overrides()
    all_vi = [vi.lower() for _, vi in pairs]
    total = len(all_vi)
    index = collections.defaultdict(list)
    for number, (english, _) in enumerate(pairs):
        for token in set(re.findall(r"[a-z']+", english.lower())):
            index[token].append(number)

    base_cache = {}
    lacking, unsure = [], []
    packs = {level: [] for level in LEVELS}
    missing = 0
    for (word, pos), info in words.items():
        allowed = POS_WIKT[pos]
        entries = [e for e in dictionary.get(word, []) if e.get('pos') in allowed]
        candidates = []
        for entry in entries:
            for sense in entry.get('senses', []):
                for gloss in sense.get('glosses', [])[:1]:
                    gloss = clean_gloss(gloss)
                    if gloss:
                        candidates.append({'gloss': gloss, 'examples': sense.get('examples', [])})
        override = overrides.get((word, POS_SHORT[pos]))
        if not candidates and not override:
            missing += 1
            continue

        numbers = sorted({n for form in forms(word.lower()) for n in index.get(form, [])})
        translations = [all_vi[n] for n in numbers[:600]]
        if candidates:
            chosen, confident = pick_sense(candidates, translations, total, base_cache, all_vi)
        else:
            chosen, confident = None, False
        meaning = shorten(override or candidates[chosen]['gloss'])
        others = [c['gloss'] for i, c in enumerate(candidates) if i != chosen and len(c['gloss']) <= 60 and not c['gloss'].startswith('(') and c['gloss'] != meaning][:2]

        terms = gloss_terms(meaning)
        scored = []
        for number in numbers:
            english, vietnamese = pairs[number]
            count = len(english.split())
            if not 3 <= count <= 14 or len(english) > 80 or len(vietnamese) > 90:
                continue
            if BLOCK_VI.search(vietnamese) or (BLOCK_EN.search(english) and not BLOCK_EN.search(word)):
                continue
            matches = any(has_term(vietnamese.lower(), term) for term in terms)
            scored.append(((not matches, abs(count - 7), len(english), number), english, vietnamese))
        examples, seen = [], set()
        for _, english, vietnamese in sorted(scored):
            if english.lower() not in seen:
                seen.add(english.lower())
                examples.append([english, vietnamese])
            if len(examples) == 2:
                break
        if not examples and chosen is not None:
            for example in candidates[chosen]['examples']:
                if example.get('text') and example.get('translation') and len(example['text']) <= 80 and not BLOCK_EN.search(example['text']):
                    examples.append([example['text'], example['translation']])
                    break

        sound = ipa.get(word.lower()) or next((s['ipa'] for e in entries for s in e.get('sounds', []) if str(s.get('ipa', '')).startswith('/')), '')
        entry = {'id': f'{word}:{POS_SHORT[pos]}', 'w': word, 'p': POS_SHORT[pos], 'm': meaning}
        if sound:
            entry['i'] = sound
        if others:
            entry['d'] = others
        if examples:
            entry['x'] = examples
        topics = [key for key, (_, _, names) in TOPICS.items() if info['topics'].intersection(names)]
        if topics:
            entry['t'] = topics
        # Thứ tự học trong một trình độ: từ hay gặp và có câu ví dụ lên trước.
        rank = (word.lower() in TOO_BASIC, pos not in ('noun', 'adjective', 'verb'), not examples, not (confident or override), -len(numbers), word)
        packs[info['level']].append((rank, entry))
        if not (confident or override):
            unsure.append(f"{info['level']}|{word}|{POS_SHORT[pos]}|{meaning[:60]}")
        if not examples:
            lacking.append((entry, word, pos))

    # Thêm sau khi đã xếp thứ tự: câu một thứ tiếng không làm từ được ưu tiên học trước.
    english_only = add_english_examples(source, lacking, words)
    if len(sys.argv) > 2:  # danh sách nghĩa máy tự đoán, để người rà và ghi vào vocab-overrides.txt
        pathlib.Path(sys.argv[2]).write_text('\n'.join(sorted(unsure)) + '\n', encoding='utf-8')

    OUT.mkdir(parents=True, exist_ok=True)
    curated = json.loads((ROOT / 'scripts' / 'vocab-curated.json').read_text(encoding='utf-8'))
    manifest = {'version': 1, 'levels': [], 'topics': [], 'special': []}
    seen_ids = set()
    everything = []
    for level in LEVELS:
        rows = []
        for _, entry in sorted(packs[level], key=lambda item: item[0]):
            if entry['id'] not in seen_ids:
                seen_ids.add(entry['id'])
                rows.append(entry)
        write(OUT / f'{level.lower()}.json', rows)
        manifest['levels'].append({'id': level.lower(), 'name': level, 'count': len(rows)})
        everything += [(level.lower(), entry) for entry in rows]
    for key, (name, icon, _) in TOPICS.items():
        count = sum(1 for _, entry in everything if key in entry.get('t', []))
        manifest['topics'].append({'id': key, 'name': name, 'icon': icon, 'count': count})
    for pack in curated['packs']:
        rows = []
        for number, row in enumerate(pack['items']):
            word, meaning, english, vietnamese = row
            entry = {'id': f"{pack['id']}:{number}:{re.sub(r'[^a-z0-9]+', '-', word.lower()).strip('-')}", 'w': word, 'p': pack.get('pos', ''), 'm': meaning, 'x': [[english, vietnamese]]}
            sound = ipa.get(word.lower())
            if sound:
                entry['i'] = sound
            rows.append(entry)
        write(OUT / f"{pack['id']}.json", rows)
        manifest['special'].append({'id': pack['id'], 'name': pack['name'], 'icon': pack['icon'], 'note': pack['note'], 'count': len(rows)})
    write(OUT / 'index.json', manifest)
    total_words = sum(level['count'] for level in manifest['levels'])
    with_example = sum(1 for _, entry in everything if entry.get('x'))
    print(f'{total_words} tu theo trinh do, {with_example} co cau vi du ({english_only} chi co tieng Anh); bo {missing} tu khong co nghia')
    print('goi rieng:', {p['id']: p['count'] for p in manifest['special']}, 'chu de:', {t['id']: t['count'] for t in manifest['topics']})


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
