# -*- coding: utf-8 -*-
"""飞书导出数据 -> 小程序云数据库结构。

输入:  import-data/raw/*.json（由 export_json.py 从 门店运营.xlsx 导出）
输出:  import-data/out/members.json, records.json, report.json
只读源数据，不改动任何原始文件。
"""
import json, os, re, secrets, datetime, collections

BASE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(BASE, 'raw')
OUT = os.path.join(BASE, 'out')
os.makedirs(OUT, exist_ok=True)

COACH_ID = os.environ.get('FITNESS_COACH_ID', '').strip()  # 教练账号 owner_id，通过环境变量注入
if not COACH_ID:
    raise SystemExit('请先设置环境变量 FITNESS_COACH_ID（教练微信 owner_id）')
TODAY = datetime.date(2026, 12, 24)             # 导入基准日，用于算年龄/判断方案是否过期
BIND_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def load(name):
    with open(os.path.join(RAW, name + '.json'), encoding='utf-8') as f:
        return json.load(f)


def s(v):
    return '' if v is None else str(v).strip()


def age_from(birth, today=TODAY):
    if not birth:
        return ''
    try:
        y, m, d = [int(x) for x in birth.split('-')]
    except Exception:
        return ''
    age = today.year - y - ((today.month, today.day) < (m, d))
    return age if 0 < age < 110 else ''


def split_multi(v):
    return [x.strip() for x in re.split(r'\s*[,，]\s*', s(v)) if x.strip()]


def parse_note(raw):
    """会员备注：拆出门店，其余留备注。兼容 ['港汇店', '花园城店']\\n... / 港汇店｜..."""
    text = s(raw)
    if not text:
        return '', ''
    store = ''
    rest = text
    if text.startswith('['):
        m = re.match(r"^\[(.*?)\]\s*\n?(.*)$", text, re.S)
        if m:
            store = '、'.join(re.findall(r"'([^']+)'", m.group(1)))
            rest = m.group(2)
    else:
        m = re.match(r'^(花园城店|港汇店|花园城|港汇)\s*(?:[｜|；;，,：:]\s*)?(.*)$', text, re.S)
        if m:
            store = m.group(1)
            rest = m.group(2)
    return store, rest.strip()


def make_bind_codes(n):
    codes, seen = [], set()
    while len(codes) < n:
        code = ''.join(secrets.choice(BIND_ALPHABET) for _ in range(8))
        if code in seen or len(set(code)) == 1:
            continue
        seen.add(code)
        codes.append(code)
    return codes


# ---------------------------------------------------------------- members
raw_members = load('members')
members, name_to_mid = [], {}
codes = make_bind_codes(len(raw_members))
now_iso = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')

skipped = []
for i, m in enumerate(raw_members):
    name = s(m.get('姓名'))
    mid = 'member-' + s(m.get('会员ID'))
    status_raw = s(m.get('会员状态'))
    if '活跃' in status_raw:
        status, status_label = 'active', '活跃'
    elif '沉睡' in status_raw:
        status, status_label = 'inactive', '沉睡'
    elif '流失' in status_raw:
        status, status_label = 'inactive', '已流失'
    else:
        status, status_label = 'active', '活跃'
    store, note = parse_note(m.get('备注'))
    flag = re.sub(r'[🟢🟡🔴⚪\s]+', '', s(m.get('健康红旗'))) or ''
    data = {
        'name': name,
        'phone': s(m.get('联系电话')),
        'gender': s(m.get('性别')),
        'birthDate': s(m.get('出生日期')),
        'age': age_from(s(m.get('出生日期'))),
        'joinDate': s(m.get('入会日期')),
        'status': status,
        'statusRaw': status_label,
        'goals': split_multi(m.get('健身目标')),
        'store': store,
        'note': note,
        'healthFlag': flag,
        'healthDetail': s(m.get('健康详情')),
        'coachName': s(m.get('负责教练')) or '马可',
        'memberNo': s(m.get('会员ID')),
        'lunarBirthday': s(m.get('农历生日')),
        'feishuOpenId': s(m.get('飞书OpenID')),
        'feishuUser': s(m.get('飞书用户')),
        'wxOpenid': s(m.get('微信OpenID')),
        'bindCode': codes[i],
        'source': 'feishu',
        'importedAt': now_iso,
    }
    if name:
        name_to_mid[name.lower()] = mid
    members.append({'id': mid, 'data': data})


def find_mid(name):
    return name_to_mid.get(s(name).lower(), '')


member_name = {m['id']: m['data']['name'] for m in members}

# ---------------------------------------------------------------- assessments
assessments = []
for t in load('bodyTests'):
    mn = s(t.get('关联会员'))
    mid = find_mid(mn)
    if not mid:
        skipped.append({'table': '体测记录(新)', 'reason': '关联会员为空，无法归属',
                        'row': {'体测编号': t.get('体测编号'), '测试日期': t.get('测试日期'),
                                '体重': t.get('体重(kg)'), '备注': t.get('备注')}})
        continue
    date = s(t.get('测试日期'))
    assessments.append({
        'kind': 'assessment', 'member_id': mid,
        'created_at': (date + 'T12:00:00.000Z') if date else now_iso,
        'data': {
            'date': date,
            'weight': t.get('体重(kg)'),
            'skeletalMuscle': t.get('骨骼肌(kg)'),
            'bodyFatRate': t.get('体脂率(%)'),
            'waistHipRatio': t.get('腰臀比'),
            'healthScore': t.get('健康评分'),
            'note': s(t.get('备注')),
            'testNo': s(t.get('体测编号')),
            'coachName': s(t.get('教练')) or '马可',
            'memberId': mid,
            'memberName': mn,
            'source': 'feishu',
        }
    })

# ---------------------------------------------------------------- daily plans
plans_raw = load('dailyPlans')
groups = collections.OrderedDict()
for p in plans_raw:
    key = (s(p.get('关联会员')), s(p.get('训练日期')))
    groups.setdefault(key, []).append(p)


def is_text_row(p):
    name = s(p.get('动作名称'))
    return ('\n' in name) or (p.get('组数') is None and p.get('次数') is None)


def clean_ex_name(name):
    name = name.strip()
    if ' | ' in name:
        name = name.rsplit(' | ', 1)[1].strip()
    return name


DUR_RE = re.compile(r'(?:总时长|时长|耗时|约)[^0-9\n]{0,4}(\d{1,3})\s*(?:分钟|min)', re.I)
DUR2_RE = re.compile(r'(\d{1,3})\s*(?:分钟|min)\s*(?:完成|结束)')
HOUR_RE = re.compile(r'(?:总时长|时长|耗时|约)[^0-9\n]{0,4}(\d(?:\.\d)?)\s*小时')


def guess_duration(text):
    """只认「总时长/时长」这类整节时长说法，不把热身里的 12min 当整节时长。"""
    text = text or ''
    for rx, mul in ((DUR_RE, 1), (DUR2_RE, 1)):
        m = rx.search(text)
        if m:
            n = int(m.group(1)) * mul
            if 10 <= n <= 240:
                return n
    m = HOUR_RE.search(text)
    if m:
        n = int(float(m.group(1)) * 60)
        if 10 <= n <= 240:
            return n
    return 0


daily_plans = []
for (mn, date), rows in groups.items():
    mid = find_mid(mn)
    if not mid:
        skipped.append({'table': '日常训练计划', 'reason': '关联会员未匹配到会员表',
                        'row': {'关联会员': mn, '训练日期': date, '人数': len(rows)}})
        continue
    texts, notes, exercises = [], [], []
    duration = 0
    for r in rows:
        dur = r.get('运动时长(分钟)')
        if isinstance(dur, (int, float)) and dur > duration:
            duration = int(dur)
        raw_name = s(r.get('动作名称'))
        note = s(r.get('训练笔记'))
        if is_text_row(r):
            if raw_name and raw_name not in texts:
                texts.append(raw_name)
            if note and note not in notes:
                notes.append(note)
        else:
            sets = r.get('组数')
            reps = r.get('次数')
            weight = r.get('重量(kg)')
            rest = r.get('休息(秒)')
            exercises.append({
                'exerciseId': 'fs-daily-%s-%d' % (date or 'nodate', len(exercises) + 1),
                'name': clean_ex_name(raw_name),
                'category': s(r.get('训练类型')),
                'level': '',
                'coverUrl': '', 'videoUrl': '',
                'sets': sets if sets is not None else (1 if reps is not None else 3),
                'reps': s(reps) if reps is not None else '自选',
                'rest': rest if rest is not None else 60,
                'weight': (str(weight).rstrip('0').rstrip('.') if isinstance(weight, float) else str(weight)) if weight not in (None, 0) else '',
                'notes': note,
                'completed': False,
            })
    desc_parts = []
    if texts:
        desc_parts.append('\n\n'.join(texts))
    if notes:
        desc_parts.append('【教练笔记】\n' + '\n'.join(notes))
    description = '\n\n'.join(desc_parts)
    if not duration:
        duration = guess_duration('\n'.join(texts) + '\n' + '\n'.join(notes)) or 60
    if date:
        name = '%s 训练课' % date
    else:
        first = texts[0].split('\n')[0] if texts else ''
        m = re.match(r'^(Day\s*[A-Z].*?)(?:\s*\|.*)?$', first)
        name = m.group(1).strip() if m else '补录训练课（日期未标注）'
    created = (date + 'T10:00:00.000Z') if date else '2026-10-01T10:00:00.000Z'
    daily_plans.append({
        'kind': 'plan', 'member_id': mid,
        'created_at': (date + 'T10:00:00.000Z') if date else now_iso,
        'data': {
            'memberId': mid, 'memberName': mn, 'coachId': COACH_ID,
            'name': name, 'title': name,
            'goal': '', 'difficulty': 2, 'duration': duration,
            'description': description,
            'exercises': exercises,
            'days': [{'day': 1, 'title': '第1天', 'exercises': exercises, 'completed': False}],
            'status': 'archived', 'statusRaw': '历史训练',
            'planDate': date, 'assessmentId': '',
            'source': 'feishu', 'sourceTable': '日常训练计划',
            'createdAt': created, 'updatedAt': created, 'publishedAt': created,
        }
    })

# ---------------------------------------------------------------- stage plans
stage_plans = []
used_names = collections.Counter()
raw_stages = load('stagePlans')
name_counts = collections.Counter((s(x.get('关联会员')), s(x.get('方案名称'))) for x in raw_stages)
for st in raw_stages:
    mn = s(st.get('关联会员'))
    mid = find_mid(mn)
    if not mid:
        skipped.append({'table': '训练阶段方案', 'reason': '关联会员未匹配到会员表',
                        'row': {'方案名称': st.get('方案名称'), '关联会员': mn}})
        continue
    status_raw = s(st.get('状态'))
    start = s(st.get('开始日期'))
    end = s(st.get('结束日期'))
    base_name = s(st.get('方案名称'))
    core = s(st.get('核心策略'))
    name = base_name
    if name_counts[(mn, base_name)] > 1:
        # 同名方案（蒋谦-适应期 ×3 等）：用正文里的「🏋️ 标题」行区分
        m = re.search(r'🏋️\s*([^\n]+)', core)
        suffix = m.group(1).strip() if m else ''
        suffix = re.sub(r'^[^·]+·\s*', '', suffix).strip() or suffix
        if suffix:
            name = '%s（%s）' % (base_name, suffix)
    # 同一会员下仍重复时追加序号，保证教练列表里能区分
    used_names[(mid, name)] += 1
    if used_names[(mid, name)] > 1:
        name = '%s #%d' % (name, used_names[(mid, name)])
    ongoing = ('进行中' in status_raw)
    expired = bool(end and end < TODAY.isoformat())
    status = 'active' if (ongoing and not expired) else 'archived'
    if ongoing and expired:
        status_label = '已结束'
    elif ongoing:
        status_label = '进行中'
    elif '中断' in status_raw:
        status_label = '已中断'
    else:
        status_label = '已完成'
    duration = guess_duration(core) or 60
    created = (start + 'T10:00:00.000Z') if start else '2026-05-01T10:00:00.000Z'
    stage_plans.append({
        'kind': 'plan', 'member_id': mid,
        'created_at': (start + 'T10:00:00.000Z') if start else now_iso,
        'data': {
            'memberId': mid, 'memberName': mn, 'coachId': COACH_ID,
            'name': name, 'title': name,
            'goal': '', 'difficulty': 2, 'duration': duration,
            'description': core,
            'exercises': [], 'days': [],
            'status': status, 'statusRaw': status_label,
            'startDate': start, 'endDate': end,
            'assessmentId': '',
            'source': 'feishu', 'sourceTable': '训练阶段方案',
            'createdAt': created, 'updatedAt': created, 'publishedAt': created,
        }
    })

# ---------------------------------------------------------------- diets
diets = []
for d in load('dietLogs'):
    mn = s(d.get('关联会员'))
    mid = find_mid(mn)
    if not mid:
        skipped.append({'table': '饮食打卡', 'reason': '关联会员未匹配到会员表',
                        'row': {'打卡日期': d.get('打卡日期'), '关联会员': mn}})
        continue
    date = s(d.get('打卡日期'))
    review = s(d.get('备注'))
    diets.append({
        'kind': 'diet', 'member_id': mid,
        'created_at': (date + 'T12:00:00.000Z') if date else now_iso,
        'data': {
            'date': date, 'meal': s(d.get('餐次')), 'content': s(d.get('食物内容')),
            'calories': d.get('热量估算(kcal)'),
            'note': '',
            # 历史记录统一标记为已处理，避免教练工作台「待点评」冒出 200+ 条旧账
            'reviewNote': review, 'reviewed': True,
            'reviewedAt': (date + 'T13:00:00.000Z') if date else '',
            'memberId': mid, 'memberName': mn, 'coachName': s(d.get('速览')) or '马可',
            'source': 'feishu', 'sourceTable': '饮食打卡',
        }
    })

records = assessments + daily_plans + stage_plans + diets

with open(os.path.join(OUT, 'members.json'), 'w', encoding='utf-8') as f:
    json.dump(members, f, ensure_ascii=False)
with open(os.path.join(OUT, 'records.json'), 'w', encoding='utf-8') as f:
    json.dump(records, f, ensure_ascii=False)
report = {
    'members': len(members),
    'assessments': len(assessments),
    'dailyPlans': len(daily_plans),
    'stagePlans': len(stage_plans),
    'stagePlansActive': [p['data']['name'] for p in stage_plans if p['data']['status'] == 'active'],
    'dietLogs': len(diets),
    'recordsTotal': len(records),
    'skipped': skipped,
}
with open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8') as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
print(json.dumps(report, ensure_ascii=False, indent=2))
