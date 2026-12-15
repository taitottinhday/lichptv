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
    'become': 'became becoming', 'wake': 'woke woken', 'steal': 'stole stolen', 'hang': 'hung', 'bite': 'bit bitten', 'blow': 'blew blown',
    'feed': 'fed', 'forgive': 'forgave forgiven', 'freeze': 'froze frozen', 'hide': 'hid hidden', 'lay': 'laid', 'lead': 'led', 'lend': 'lent',
    'light': 'lit', 'mean': 'meant', 'shake': 'shook shaken', 'shine': 'shone', 'shoot': 'shot', 'show': 'shown', 'sink': 'sank sunk',
    'slide': 'slid', 'spin': 'spun', 'spring': 'sprang sprung', 'stick': 'stuck', 'strike': 'struck stricken', 'swear': 'swore sworn',
    'sweep': 'swept', 'swing': 'swung', 'tear': 'tore torn', 'weave': 'wove woven', 'weep': 'wept', 'wind': 'wound', 'arise': 'arose arisen',
    'bear': 'bore born borne', 'beat': 'beaten', 'bend': 'bent', 'bleed': 'bled', 'breed': 'bred', 'cling': 'clung', 'creep': 'crept',
    'deal': 'dealt', 'flee': 'fled', 'forbid': 'forbade forbidden', 'kneel': 'knelt', 'leap': 'leapt', 'learn': 'learnt', 'mistake': 'mistook mistaken',
    'overcome': 'overcame', 'shrink': 'shrank shrunk', 'sow': 'sown', 'tread': 'trod trodden', 'withdraw': 'withdrew withdrawn', 'dream': 'dreamt',
    'grind': 'ground', 'plead': 'pled', 'undergo': 'underwent undergone', 'overtake': 'overtook overtaken', 'swell': 'swollen',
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


def headwords(source):
    """Mọi từ có trong danh sách CEFR, kể cả loại từ không làm thẻ (the, of, her...)."""
    found = set()
    for name in ('cefrj-vocabulary-profile-1.5.csv', 'octanove-vocabulary-profile-c1c2-1.0.csv'):
        for row in csv.DictReader((source / name).open(encoding='utf-8-sig')):
            found.update(part.strip().lower() for part in row['headword'].split('/'))
    return found


def read_dictionary(source):
    """Mọi mục tiếng Anh có nghĩa tiếng Việt, chỉ giữ phần cần dùng cho đỡ tốn bộ nhớ."""
    entries = collections.defaultdict(list)
    with gzip.open(source / 'raw-wiktextract-data.jsonl.gz', 'rt', encoding='utf-8') as handle:
        for line in handle:
            if '"en"' not in line:
                continue
            item = json.loads(line)
            if item.get('lang_code') == 'en' and item.get('word'):
                senses = [{'glosses': s.get('glosses', [])[:1],
                           'examples': [{'text': e.get('text'), 'translation': e.get('translation')} for e in s.get('examples', [])[:2]]}
                          for s in item.get('senses', [])]
                sounds = [{'ipa': s['ipa']} for s in item.get('sounds', []) if s.get('ipa')][:2]
                # Cụm động từ và thành ngữ của từ nằm ở "related" ("to give up", kèm ví dụ).
                related = [{'word': r['word'], 'senses': r.get('senses') or [r.get('sense') or '']}
                           for r in item.get('related', []) if ' ' in r.get('word', '')]
                entries[item['word']].append({'pos': item.get('pos'), 'senses': senses, 'sounds': sounds, 'related': related})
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
    if '#switch' in text or 'cần một định nghĩa' in text:
        return ''
    text = re.sub(r'\[\[|\]\]|\|\S*', ' ', text)  # ngoặc và gạch wiki còn sót
    text = re.sub(r'\((?:từ|nghĩa) (?:mỹ|anh)[^()]*\)', ' ', text, flags=re.I)
    if text.strip(' .').lower() in ('trạng từ', 'phó từ', 'tính từ', 'danh từ', 'động từ'):
        return ''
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
BLOCK_ENGLISH_ONLY = re.compile(r"\b(die|died|dies|dead|death|hate\w*|stupid|idiot\w*|war|bomb\w*|drugs?|divorce\w*|cancer"
                                r"|homo\w*|gay|lesbian|islam\w*|muslim\w*|christian\w*|jew\w*|judaism|zion\w*|israel\w*|palestin\w*|algeria\w*|berber\w*|kabyl\w*"
                                r"|immigra\w*|communis\w*|terror\w*|slave\w*|racis\w*|trump|biden|putin|obama|dictator\w*|government"
                                r"|topless|sadis\w*|erotic\w*|porn\w*|virgin\w*|breasts?|condom\w*|masturbat\w*|intercourse|orgasm\w*|seduc\w*)\b", re.I)


def fits_pos(pos, word, tokens, at):
    form, before = tokens[at], tokens[at - 1] if at else ''
    if pos == 'noun':
        return before in BEFORE_NOUN or (form != word and form.endswith('s') and before not in BEFORE_VERB)
    if pos == 'adjective':
        return before in BEFORE_ADJECTIVE
    if pos == 'adverb' or pos == 'interjection' or pos == 'number':
        return form == word
    return before not in BEFORE_NOUN and (before in BEFORE_VERB or form.endswith('ed'))


def make_lemma(core, others):
    """Trả về hàm đổi một chữ trong câu về từ gốc; từ thông dụng được ưu tiên hơn từ hiếm trùng mặt chữ."""
    def inflections(heads):
        table = {}
        for head in heads:
            for form in forms(head):
                if form not in heads and len(head) > len(table.get(form, '')):
                    table[form] = head
        return table
    core_forms, other_forms = inflections(core), inflections(others)

    def lemma(token):
        if token in core:
            return token
        if token in core_forms:
            return core_forms[token]
        return token if token in others else other_forms.get(token)
    return lemma


def usable_sentences(source):
    """Câu tiếng Anh ngắn, sạch của Tatoeba: (mã số, câu, các chữ viết thường)."""
    with bz2.open(source / 'eng_sentences.tsv.bz2', 'rt', encoding='utf-8') as handle:
        for line in handle:
            key, _, english = line.rstrip('\n').split('\t')[:3]
            if len(english) > 75 or not english[:1].isupper() or english[-1:] not in '.?!' or '"' in english or not english.isascii() or re.search(r'\d', english):
                continue
            tokens = re.findall(r"[a-z']+", english.lower())
            if 4 <= len(tokens) <= 13:
                yield int(key), english, tokens


def add_english_examples(source, lacking, kinds, lemma, keep=2):
    """Từ nào chưa có câu song ngữ thì lấy câu tiếng Anh của Tatoeba (để trống phần dịch)."""
    wanted = collections.defaultdict(list)
    for number, (_, word, _) in enumerate(lacking):
        wanted[word.lower()].append(number)
    best = collections.defaultdict(list)
    for key, english, tokens in usable_sentences(source):
        for at, token in enumerate(tokens):
            for number in wanted.get(lemma(token), ()):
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
                found.append(((not fits, names, abs(len(tokens) - 8), len(english), key), english))
                found.sort()
                del found[keep:]
    for number, found in best.items():
        lacking[number][0]['x'] = [[english, ''] for _, english in found]
    return len(best)


# ---- Kho tra cứu mở rộng: mọi từ và cụm từ còn lại ------------------------------------------------------------
SINGLE = re.compile(r'[a-z]+(?:-[a-z]+)*')
PHRASE = re.compile(r"[a-z][a-z'-]*(?: [a-z][a-z'-]*){1,4}")
POS_EXTENDED = {'noun': 'n', 'verb': 'v', 'adj': 'adj', 'adv': 'adv', 'intj': 'thán từ', 'num': 'số', 'phrase': 'cụm từ',
                'proverb': 'tục ngữ', 'prep': 'giới từ', 'conj': 'liên từ', 'pron': 'đại từ', 'det': 'hạn định từ'}
PARTICLES = set('up down out in on off after for with away back over into about around through along across by at to of forward apart together'.split())
# Nghĩa kiểu này để tra thì được, không đem làm thẻ học.
NOT_FOR_STUDY = re.compile(r'quá khứ|phân từ|số nhiều của|viết tắt|dạng (viết|quá khứ|số nhiều|hiện tại|phân từ|rút gọn)|từ cổ|từ hiếm|từ lóng|tục tĩu|miệt thị|cách viết|biến thể|ngôi thứ|so sánh (hơn|nhất) của|^(\([^)]*\) )?(xem|như) ', re.I)
BAND_SIZE, BAND_LIMIT = 2000, 10


def shard_key(word):
    second = word[1] if len(word) > 1 and word[1].isascii() and word[1].isalpha() else '_'
    return word[0] + second


def phrase_variants(phrases):
    """"give up" cũng phải khớp "gave up", "gives up"."""
    table = {}
    for phrase in phrases:
        first, *rest = phrase.split(' ')
        for form in forms(first):
            table.setdefault(' '.join([form, *rest]), phrase)
        table.setdefault(phrase + 's', phrase)
    return table


def follows_article(tokens, phrase, variants):
    return any(at and tokens[at - 1] in BEFORE_NOUN and variants.get(' '.join(tokens[at:at + length])) == phrase
               for at in range(len(tokens)) for length in range(2, 6))


def phrases_in(tokens, variants, starts):
    found = set()
    for at, token in enumerate(tokens):
        if token not in starts:
            continue
        for length in range(2, 6):
            phrase = variants.get(' '.join(tokens[at:at + length]))
            if phrase:
                found.add(phrase)
    return found


def related_senses(texts):
    """Mỗi nghĩa của một cụm: dòng đầu là nghĩa, các dòng "*#: câu — dịch" là ví dụ."""
    for text in texts:
        lines = text.split('\n')
        examples = []
        for line in lines[1:]:
            english, separator, vietnamese = re.sub(r'^\W+', '', line).partition(' — ')
            if separator:
                examples.append({'text': english.strip(), 'translation': vietnamese.strip()})
        gloss = clean_gloss(lines[0])
        if gloss:
            yield {'gloss': gloss, 'examples': examples}


def add_phrases(grouped, dictionary, core_ids):
    """Đưa cụm động từ / thành ngữ vào kho: "to give up" thành động từ "give up"."""
    for items in dictionary.values():
        for item in items:
            for related in item.get('related', []):
                phrase = related['word'].strip()
                verb = phrase.startswith('to ')
                phrase = phrase[3:] if verb else phrase
                pos = 'v' if verb or (phrase, 'v') in grouped else 'cụm từ'
                if not (SINGLE.fullmatch(phrase) or PHRASE.fullmatch(phrase)) or f'{phrase}:{pos}' in core_ids:
                    continue
                if not verb and any((phrase, other) in grouped for other in ('n', 'v', 'adj', 'adv')):
                    continue
                group = grouped.setdefault((phrase, pos), {'senses': [], 'sounds': []})
                for sense in related_senses(related['senses']):
                    if all(sense['gloss'] != other['gloss'] for other in group['senses']):
                        group['senses'].append(sense)


def build_dictionary(source, dictionary, pairs, all_vi, ipa, overrides, core_ids, core_heads, lemma, base_cache, phrasebook):
    grouped = {}
    examples_by_hand = {}
    for phrase, meaning, english, vietnamese in phrasebook:
        grouped[(phrase, 'v')] = {'senses': [{'gloss': meaning, 'examples': []}], 'sounds': []}
        overrides[(phrase, 'v')] = meaning
        examples_by_hand[f'{phrase}:v'] = [[english, vietnamese]]
    for word, items in dictionary.items():
        if not (SINGLE.fullmatch(word) or PHRASE.fullmatch(word)):
            continue
        for item in items:
            pos = POS_EXTENDED.get(item['pos'])
            if not pos or f'{word}:{pos}' in core_ids:
                continue
            group = grouped.setdefault((word, pos), {'senses': [], 'sounds': []})
            for sense in item['senses']:
                for gloss in sense['glosses']:
                    gloss = clean_gloss(gloss)
                    if gloss and all(gloss != other['gloss'] for other in group['senses']):
                        group['senses'].append({'gloss': gloss, 'examples': sense['examples']})
            group['sounds'] += item['sounds']
    add_phrases(grouped, dictionary, core_ids)

    phrases = {word for word, _ in grouped if ' ' in word}
    variants = phrase_variants(phrases)
    starts = {variant.split(' ')[0] for variant in variants}

    paired = collections.defaultdict(list)  # từ -> các câu song ngữ có dùng nó
    for number, (english, _) in enumerate(pairs):
        tokens = re.findall(r"[a-z']+", english.lower())
        for head in {lemma(token) for token in tokens} | phrases_in(tokens, variants, starts):
            if head:
                paired[head].append(number)

    frequency = collections.Counter()
    phrase_examples = {}
    for key, english, tokens in usable_sentences(source):
        # Chữ viết hoa giữa câu thường là tên riêng (Tom, Boston), không tính.
        for token in {t for t in re.findall(r"[A-Za-z']+", english) if t.islower()}:
            head = lemma(token)
            if head:
                frequency[head] += 1
        for phrase in phrases_in(tokens, variants, starts):
            # "a blow in the face" không phải cụm động từ "blow in".
            if (phrase, 'v') in grouped and follows_article(tokens, phrase, variants):
                continue
            frequency[phrase] += 1
            if BLOCK_EN.search(english) or BLOCK_ENGLISH_ONLY.search(english):
                continue
            rank = (abs(len(tokens) - 8), len(english), key)
            if phrase not in phrase_examples or rank < phrase_examples[phrase][0]:
                phrase_examples[phrase] = (rank, english)

    entries, lacking, bilingual = [], [], set()
    for (word, pos), group in sorted(grouped.items()):
        candidates = group['senses']
        override = overrides.get((word, pos))
        if not candidates and not override:
            continue
        numbers = paired.get(word, [])[:200]
        chosen = None
        if candidates:
            chosen, _ = pick_sense(candidates, [all_vi[n] for n in numbers], len(all_vi), base_cache, all_vi)
        meaning = shorten(override or candidates[chosen]['gloss'])
        entry = {'id': f'{word}:{pos}', 'w': word, 'p': pos, 'm': meaning}
        sound = ipa.get(word) or next((s['ipa'] for s in group['sounds'] if str(s['ipa']).startswith('/')), '')
        if sound:
            entry['i'] = sound
        others = [c['gloss'] for i, c in enumerate(candidates) if i != chosen and len(c['gloss']) <= 60 and not c['gloss'].startswith('(') and c['gloss'] != meaning][:2]
        if others:
            entry['d'] = others
        terms = gloss_terms(meaning)
        scored = []
        for number in numbers:
            english, vietnamese = pairs[number]
            count = len(english.split())
            if 3 <= count <= 14 and len(english) <= 80 and len(vietnamese) <= 90 and not BLOCK_VI.search(vietnamese) and (not BLOCK_EN.search(english) or BLOCK_EN.search(word)):
                scored.append(((not any(has_term(vietnamese.lower(), term) for term in terms), abs(count - 7), len(english), number), english, vietnamese))
        if scored:
            _, english, vietnamese = min(scored)
            entry['x'] = [[english, vietnamese]]
            bilingual.add(entry['id'])
        elif chosen is not None:
            for example in candidates[chosen]['examples']:
                if example.get('text') and example.get('translation') and len(example['text']) <= 80 and not BLOCK_EN.search(example['text']):
                    entry['x'] = [[example['text'], example['translation']]]
                    break
        if 'x' not in entry:
            if word in phrase_examples:
                entry['x'] = [[phrase_examples[word][1], '']]
            elif ' ' not in word and word in frequency and pos in ('n', 'v', 'adj', 'adv'):
                lacking.append((entry, word, {'n': 'noun', 'v': 'verb', 'adj': 'adjective', 'adv': 'adverb'}[pos]))
        if entry['id'] in examples_by_hand:
            entry['x'] = examples_by_hand[entry['id']]
            bilingual.add(entry['id'])
            lacking[:] = [row for row in lacking if row[0] is not entry]
        entries.append(entry)

    kinds = collections.Counter(word for word, _ in grouped)
    add_english_examples(source, lacking, kinds, lemma, keep=1)
    for entry in entries:  # "f": số câu có dùng từ, để kết quả tra xếp từ hay gặp lên trước
        if frequency[entry['w']]:
            entry['f'] = frequency[entry['w']]
    return entries, frequency, bilingual


def study_packs(entries, frequency, bilingual, known_words):
    """Các gói học lấy từ kho mở rộng: từ hay gặp nhất trước."""
    fine = lambda entry: 'x' in entry and not NOT_FOR_STUDY.search(entry['m']) and not BLOCK_VI.search(entry['m']) and not BLOCK_EN.search(entry['w'])
    order = ('n', 'v', 'adj', 'adv')
    best = {}
    phrasal, idiom, seen = [], [], set()
    for entry in entries:
        word, pos = entry['w'], entry['p']
        if not fine(entry):
            continue
        if ' ' in word:
            if re.match(r'\((thông tục|từ lóng)\)', entry['m'], re.I):
                continue
            parts = word.split(' ')
            if frequency[word] >= 1 and word not in seen:
                seen.add(word)
                (phrasal if pos == 'v' and len(parts) <= 3 and parts[1] in PARTICLES else idiom).append(entry)
        elif pos in order and len(word) >= 3 and word not in known_words and len(entry['m']) <= 70 and frequency[word] >= 2:
            rank = (entry['id'] not in bilingual, order.index(pos))
            if word not in best or rank < best[word][0]:
                best[word] = (rank, entry)
    common = sorted((entry for _, entry in best.values()), key=lambda e: (-frequency[e['w']], e['w']))
    by_use = lambda rows: sorted(rows, key=lambda e: (-frequency[e['w']], e['w']))
    packs = [{'id': 'phrasal', 'name': 'Cụm động từ', 'icon': '🧩', 'rows': by_use(phrasal)},
             {'id': 'idiom', 'name': 'Thành ngữ & cụm từ', 'icon': '💬', 'rows': by_use(idiom)}]
    for number in range(BAND_LIMIT):
        rows = common[number * BAND_SIZE:(number + 1) * BAND_SIZE]
        if len(rows) >= 100:
            packs.append({'id': f'x{number + 1}', 'name': f'Mở rộng {number + 1}', 'icon': '📚', 'rows': rows})
    return packs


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
    dictionary = read_dictionary(source)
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
    core_heads = {word.lower() for word, _ in words}
    other_heads = {word for word in dictionary if SINGLE.fullmatch(word)} - core_heads
    lemma = make_lemma(core_heads, other_heads)
    english_only = add_english_examples(source, lacking, collections.Counter(word for word, _ in words), lemma)
    if len(sys.argv) > 2:  # danh sách nghĩa máy tự đoán, để người rà và ghi vào vocab-overrides.txt
        pathlib.Path(sys.argv[2]).write_text('\n'.join(sorted(unsure)) + '\n', encoding='utf-8')

    OUT.mkdir(parents=True, exist_ok=True)
    curated = json.loads((ROOT / 'scripts' / 'vocab-curated.json').read_text(encoding='utf-8'))
    manifest = {'version': 2, 'levels': [], 'topics': [], 'special': [], 'more': []}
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
    core_ids = {entry['id'] for _, entry in everything}
    phrasebook = next((pack['items'] for pack in curated['packs'] if pack['id'] == 'pv'), [])
    entries, frequency, bilingual = build_dictionary(source, dictionary, pairs, all_vi, ipa, overrides, core_ids, core_heads, lemma, base_cache, phrasebook)
    function_words = {word for word, items in dictionary.items() if any(item['pos'] in ('pron', 'det', 'prep', 'conj', 'article') for item in items)}
    familiar = core_heads | headwords(source)
    # Dạng biến đổi của từ đã biết (became, younger, stolen) không phải từ mới để học.
    familiar |= {form for word in familiar for form in forms(word)}
    # Từ theo trình độ cũng cần "f" để khi tra ngược không bị từ hiếm chen lên trước.
    for level in LEVELS:
        rows = [entry for name, entry in everything if name == level.lower()]
        for entry in rows:
            if frequency[entry['w'].lower()]:
                entry['f'] = frequency[entry['w'].lower()]
        write(OUT / f'{level.lower()}.json', rows)
    for pack in study_packs(entries, frequency, bilingual, familiar | function_words | set('ought gonna wanna gotta cannot'.split())):
        rows = pack.pop('rows')
        write(OUT / f"{pack['id']}.json", rows)
        manifest['more'].append({**pack, 'count': len(rows)})
    shards = collections.defaultdict(list)
    for entry in entries:
        shards[shard_key(entry['w'])].append(entry)
    (OUT / 'dict').mkdir(exist_ok=True)
    for stale in (OUT / 'dict').glob('*.json'):
        stale.unlink()
    for key, rows in shards.items():
        write(OUT / 'dict' / f'{key}.json', rows)
    manifest['dictionary'] = {'count': len(entries), 'shards': sorted(shards)}
    write(OUT / 'index.json', manifest)
    print(f"kho mo rong: {len(entries)} muc, {sum(1 for e in entries if 'x' in e)} co cau vi du, {len(shards)} manh;",
          'goi:', {p['id']: p['count'] for p in manifest['more']})
    total_words = sum(level['count'] for level in manifest['levels'])
    with_example = sum(1 for _, entry in everything if entry.get('x'))
    print(f'{total_words} tu theo trinh do, {with_example} co cau vi du ({english_only} chi co tieng Anh); bo {missing} tu khong co nghia')
    print('goi rieng:', {p['id']: p['count'] for p in manifest['special']}, 'chu de:', {t['id']: t['count'] for t in manifest['topics']})


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
