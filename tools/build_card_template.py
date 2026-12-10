"""가정축복기도 신청서 HWPX 양식을 앱(docs/card/)에서 쓸 수 있는 조각으로 바꿉니다.

사용법: python3 tools/build_card_template.py 양식.hwpx

- 각 카드(표)의 빈칸에 {{k.A}} 같은 자리표시를 넣습니다 (k = 0 왼쪽 카드, 1 오른쪽 카드).
    A=신청자, PH=연락처, D=교구, C=구역, R1~R7=관계, N1~N7=이름, P1~P6=기도제목
- 첫 쪽(page-first.xml)과 다음 쪽(page-rest.xml, 쪽 나눔 + 표 id 자리표시)을 따로 만들어
  여러 가정을 2장씩 한 쪽에 이어 붙일 수 있게 합니다.
- 나머지 파일은 그대로 복사하고 순서를 manifest.json에 적습니다.
"""
import json
import os
import re
import sys
import zipfile

OUT = os.path.join(os.path.dirname(__file__), '..', 'docs', 'card')

CELL_FIELDS = {(1, 3): 'A', (1, 9): 'PH', (2, 3): 'D', (2, 9): 'C'}
for i in range(7):
    CELL_FIELDS[(5 + i, 4)] = f'R{i + 1}'
    CELL_FIELDS[(5 + i, 6)] = f'N{i + 1}'

LINESEG = re.compile(r'<hp:linesegarray>.*?</hp:linesegarray>', re.S)


def fill_empty_cell(tc, token):
    """빈 셀의 첫 문단에 자리표시 글자를 넣고, 줄 배치 정보는 한글이 다시 계산하도록 지웁니다."""
    m = re.search(r'<hp:p\b.*?</hp:p>', tc, re.S)
    p = m.group(0)
    new_p, n = re.subn(r'<hp:run charPrIDRef="(\d+)"/>',
                       lambda r: f'<hp:run charPrIDRef="{r.group(1)}"><hp:t>{token}</hp:t></hp:run>', p, count=1)
    assert n == 1, tc[:200]
    new_p = LINESEG.sub('', new_p)
    return tc[:m.start()] + new_p + tc[m.end():]


def mark_table(tbl, k):
    def repl_tc(m):
        tc = m.group(0)
        r = int(re.search(r'rowAddr="(\d+)"', tc).group(1))
        c = int(re.search(r'colAddr="(\d+)"', tc).group(1))
        if (r, c) in CELL_FIELDS:
            return fill_empty_cell(tc, '{{%d.%s}}' % (k, CELL_FIELDS[(r, c)]))
        if (r, c) == (12, 1):  # 기도제목 칸: "1." ~ "6." 뒤에 내용을 붙입니다
            def repl_p(pm):
                p = pm.group(0)
                nm = re.search(r'<hp:t>([1-6])\.</hp:t>', p)
                if not nm:
                    return p
                n = nm.group(1)
                p = p.replace(nm.group(0), '<hp:t>%s. {{%d.P%s}}</hp:t>' % (n, k, n))
                return LINESEG.sub('', p)
            return re.sub(r'<hp:p\b.*?</hp:p>', repl_p, tc, flags=re.S)
        return tc
    return re.sub(r'<hp:tc\b.*?</hp:tc>', repl_tc, tbl, flags=re.S)


def main(src):
    os.makedirs(OUT, exist_ok=True)
    z = zipfile.ZipFile(src)
    names = [i.filename for i in z.infolist()]
    sec = z.read('Contents/section0.xml').decode('utf-8')

    # 첫 문단(두 카드가 들어 있는 문단)을 찾습니다.
    start = sec.index('<hp:p ')
    first_tbl_end = sec.rindex('</hp:tbl>')
    end = sec.index('</hp:p>', first_tbl_end) + len('</hp:p>')
    head, page, tail = sec[:start], sec[start:end], sec[end:]

    tables = list(re.finditer(r'<hp:tbl\b.*?</hp:tbl>', page, re.S))
    assert len(tables) == 2, len(tables)
    out, last = [], 0
    for k, t in enumerate(tables):
        out.append(page[last:t.start()])
        out.append(mark_table(t.group(0), k))
        last = t.end()
    out.append(page[last:])
    page_first = ''.join(out)

    # 다음 쪽: 구역 설정(secPr)·단 설정이 든 첫 run을 빼고, 쪽 나눔을 켜고, 표 id를 쪽마다 다르게.
    page_rest = re.sub(r'<hp:run charPrIDRef="\d+"><hp:secPr\b.*?</hp:secPr>.*?</hp:run>', '', page_first,
                       count=1, flags=re.S)
    assert '<hp:secPr' not in page_rest
    page_rest = page_rest.replace('pageBreak="0"', 'pageBreak="1"', 1)
    for k, t in enumerate(tables):
        tid = re.search(r'<hp:tbl id="(\d+)"', t.group(0)).group(1)
        page_rest = page_rest.replace(f'<hp:tbl id="{tid}"', '<hp:tbl id="{{ID%d}}"' % k, 1)

    files = {
        'section-head.xml': head, 'page-first.xml': page_first,
        'page-rest.xml': page_rest, 'section-tail.xml': tail,
    }
    for fn, txt in files.items():
        with open(os.path.join(OUT, fn), 'w', encoding='utf-8') as f:
            f.write(txt)

    entries = []
    for n in names:
        if n == 'Contents/section0.xml':
            entries.append({'name': n, 'section': True})
            continue
        local = 'parts/' + n.replace('/', '__')
        os.makedirs(os.path.join(OUT, 'parts'), exist_ok=True)
        with open(os.path.join(OUT, local), 'wb') as f:
            f.write(z.read(n))
        entries.append({'name': n, 'path': local})
    with open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump({'entries': entries}, f, ensure_ascii=False, indent=1)
    tokens = sorted(set(re.findall(r'\{\{[^}]+\}\}', page_first)))
    print(f'{len(entries)} entries, {len(tokens)} tokens:', ' '.join(tokens))


if __name__ == '__main__':
    main(sys.argv[1])
