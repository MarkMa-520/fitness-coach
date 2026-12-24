// cloudfunctions/feishuSync/index.js
// 飞书多维表 <-> 小程序云数据库 同步桥
// 密钥保存在服务端云函数内，绝不下发到小程序端

const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// ============================================
// 飞书凭据（服务端专属）
// ============================================
const FEISHU = {
  APP_ID: 'cli_aacfa685da399bcf',
  APP_SECRET: process.env.FEISHU_APP_SECRET || '',
  APP_TOKEN: 'EjdCbTs2qarI4As4ZxLcRd1MnVd'
};

// ============================================
// 7 张表 table_id
// ============================================
const TABLES = {
  members: 'tblqzVHzqFN3xjdo',       // 会员基础信息（只读）
  bodyTests: 'tblM1vihl9oOH211',     // 体测记录（只读）
  trainingLogs: 'tbluIBp9vPqs5FIK',  // 日常训练计划（可写）
  stagePlans: 'tblvI30e9oBInF5C',    // 训练阶段方案（可写）
  evaluations: 'tblCin0aaP0mo9FB',   // 阶段评估报告（只读）
  dietLogs: 'tblZbi93R5Za7PQk',      // 饮食打卡（可写）
  workOrders: 'tblw7KeF4VNQE1YT'     // AI服务工单（可写）
};

// 飞书表 -> 云数据库集合
const COLLECTIONS = {
  members: 'fs_members',
  bodyTests: 'fs_bodyTests',
  trainingLogs: 'fs_trainingLogs',
  stagePlans: 'fs_stagePlans',
  evaluations: 'fs_evaluations',
  dietLogs: 'fs_dietLogs',
  workOrders: 'fs_workOrders'
};

// ============================================
// HTTPS 请求封装（Node 内置，免装依赖）
// ============================================
function httpRequest(options, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('响应解析失败: ' + data.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(new Error('飞书请求超时')); });
    if (body) req.write(body);
    req.end();
  });
}

async function feishuGet(path, token) {
  return httpRequest({
    hostname: 'open.feishu.cn',
    path,
    method: 'GET',
    headers: { 'Authorization': 'Bearer ' + token }
  });
}

async function feishuPost(path, token, payload) {
  const body = JSON.stringify(payload);
  return httpRequest({
    hostname: 'open.feishu.cn',
    path,
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body)
    }
  }, body);
}

// ============================================
// 获取 tenant_access_token
// ============================================
async function getTenantToken() {
  const res = await httpRequest({
    hostname: 'open.feishu.cn',
    path: '/open-apis/auth/v3/tenant_access_token/internal',
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  }, JSON.stringify({ app_id: FEISHU.APP_ID, app_secret: FEISHU.APP_SECRET }));

  if (res.code !== 0 || !res.tenant_access_token) {
    throw new Error('飞书鉴权失败: ' + (res.msg || JSON.stringify(res)));
  }
  return res.tenant_access_token;
}

// ============================================
// 分页拉取整张表
// ============================================
async function listAllRecords(token, tableId) {
  let all = [];
  let pageToken = '';
  let guard = 0;

  while (guard < 20) {
    guard++;
    let path = `/open-apis/bitable/v1/apps/${FEISHU.APP_TOKEN}/tables/${tableId}/records?page_size=200`;
    if (pageToken) path += '&page_token=' + encodeURIComponent(pageToken);

    const res = await feishuGet(path, token);
    if (res.code !== 0) {
      throw new Error('拉取飞书表失败[' + tableId + ']: ' + (res.msg || ''));
    }
    const items = (res.data && res.data.items) || [];
    all = all.concat(items);

    if (!res.data || !res.data.has_more || !res.data.page_token) break;
    pageToken = res.data.page_token;
  }
  return all;
}

// ============================================
// 飞书字段解析工具
// ============================================
function fxText(f) {
  if (f === undefined || f === null) return '';
  if (typeof f === 'string') return f;
  if (typeof f === 'number') return String(f);
  if (Array.isArray(f)) {
    return f.map((i) => (typeof i === 'string' ? i : (i && i.text) || '')).join('');
  }
  if (typeof f === 'object') {
    if (f.text) return f.text;
    if (f.name) return f.name;
    if (f.value) return Array.isArray(f.value) ? fxText(f.value) : String(f.value);
  }
  return '';
}

function fxNum(f) {
  if (typeof f === 'number') return f;
  if (typeof f === 'string') {
    const n = parseFloat(f);
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

// 毫秒时间戳 -> 北京时间 YYYY-MM-DD
function fxDate(f) {
  const ts = typeof f === 'number' ? f : parseInt(f, 10);
  if (!ts || isNaN(ts)) return '';
  const d = new Date(ts + 8 * 3600 * 1000);
  return d.toISOString().split('T')[0];
}

// 关联字段 -> 首个 record_id
function fxLink(f) {
  if (!f) return '';
  if (Array.isArray(f)) return f[0] || '';
  if (f.link_record_ids && f.link_record_ids.length) return f.link_record_ids[0];
  if (f.record_ids && f.record_ids.length) return f.record_ids[0];
  return '';
}

// ============================================
// 字段映射：飞书原始字段 -> 云数据库文档
// ============================================
const TRANSFORMS = {
  members: (f, recordId) => ({
    recordId,
    memberNo: fxText(f['会员ID']),
    name: fxText(f['姓名']),
    statusRaw: fxText(f['会员状态']),
    status: fxText(f['会员状态']).indexOf('活跃') >= 0 ? 'active' : 'inactive',
    gender: fxText(f['性别']),
    age: fxNum(f['当前年龄']),
    phone: fxText(f['联系电话']),
    goals: Array.isArray(f['健身目标']) ? f['健身目标'] : [],
    healthFlag: fxText(f['健康红旗']),
    joinDate: fxDate(f['入会日期']),
    lunarBirthday: fxText(f['农历生日']),
    note: fxText(f['备注(门店)'] || f['备注']),
    coachName: fxText(f['负责教练']),
    feishuUser: fxText(f['飞书用户'])
  }),
  bodyTests: (f, recordId) => ({
    recordId,
    testNo: fxText(f['体测编号']),
    date: fxDate(f['测试日期']),
    dateTs: fxNum(f['测试日期']),
    weight: fxNum(f['体重(kg)']),
    bodyFatRate: fxNum(f['体脂率(%)']),
    skeletalMuscle: fxNum(f['骨骼肌(kg)']),
    waistHipRatio: fxNum(f['腰臀比']),
    healthScore: fxNum(f['健康评分']),
    memberRecordId: fxLink(f['关联会员']),
    note: fxText(f['备注'])
  }),
  trainingLogs: (f, recordId) => ({
    recordId,
    trainNo: fxText(f['训练编号']),
    date: fxDate(f['训练日期']),
    dateTs: fxNum(f['训练日期']),
    exerciseName: fxText(f['动作名称']),
    sets: fxNum(f['组数']),
    reps: fxText(f['次数']),
    weight: fxNum(f['重量(kg)']),
    rest: fxNum(f['休息(秒)']),
    note: fxText(f['训练笔记']),
    memberRecordId: fxLink(f['关联会员']),
    planRecordId: fxLink(f['关联方案'])
  }),
  stagePlans: (f, recordId) => ({
    recordId,
    planNo: fxText(f['方案编号']),
    name: fxText(f['方案名称']),
    startDate: fxDate(f['开始日期']),
    endDate: fxDate(f['结束日期']),
    strategy: fxText(f['核心策略']),
    goal: fxText(f['阶段目标']),
    status: fxText(f['状态']),
    memberRecordId: fxLink(f['关联会员'])
  }),
  evaluations: (f, recordId) => ({
    recordId,
    reportNo: fxText(f['报告编号']),
    date: fxDate(f['评估日期']),
    type: fxText(f['评估类型']),
    weightMax: fxNum(f['体重大']),
    weightMin: fxNum(f['体重小']),
    finding: fxText(f['核心发现']),
    coachScore: fxNum(f['教练评分']),
    nextStrategy: fxText(f['下阶段策略']),
    nextDate: fxDate(f['下次评估日期']),
    memberRecordId: fxLink(f['关联会员'])
  }),
  dietLogs: (f, recordId) => ({
    recordId,
    logNo: fxText(f['打卡编号']),
    date: fxDate(f['打卡日期']),
    dateTs: fxNum(f['打卡日期']),
    mealType: fxText(f['餐次']),
    content: fxText(f['食物内容']),
    calories: fxNum(f['热量估算(kcal)']),
    note: fxText(f['备注']),
    memberRecordId: fxLink(f['关联会员'])
  }),
  workOrders: (f, recordId) => ({
    recordId,
    title: fxText(f['标题']),
    level: fxText(f['级别']),
    status: fxText(f['状态']),
    content: fxText(f['内容']),
    memberRecordId: fxLink(f['关联会员'])
  })
};

// ============================================
// 同步单张表：upsert by recordId
// ============================================
async function syncOneTable(token, tableKey) {
  const tableId = TABLES[tableKey];
  const collection = COLLECTIONS[tableKey];
  const transform = TRANSFORMS[tableKey];

  const records = await listAllRecords(token, tableId);

  // 一次性取出已有 recordId 映射，减少查询次数
  const existMap = {};
  let skip = 0;
  while (true) {
    const page = await db.collection(collection)
      .field({ recordId: true })
      .skip(skip)
      .limit(100)
      .get();
    page.data.forEach((d) => { existMap[d.recordId] = d._id; });
    if (page.data.length < 100) break;
    skip += 100;
    if (skip > 5000) break;
  }

  let added = 0, updated = 0;
  const jobs = [];

  for (const rec of records) {
    const doc = transform(rec.fields || {}, rec.record_id);
    const existId = existMap[rec.record_id];
    if (existId) {
      jobs.push(
        db.collection(collection).doc(existId)
          .update({ data: Object.assign({}, doc, { updatedAt: db.serverDate() }) })
          .then(() => { updated++; })
      );
    } else {
      jobs.push(
        db.collection(collection).add({
          data: Object.assign({}, doc, { createdAt: db.serverDate(), updatedAt: db.serverDate() })
        }).then(() => { added++; })
      );
    }
  }

  // 分批并行，避免一次性打满连接
  const BATCH = 20;
  for (let i = 0; i < jobs.length; i += BATCH) {
    await Promise.all(jobs.slice(i, i + BATCH).map((p) => p.catch((e) => { console.error('upsert fail', e.message); })));
  }

  return { table: tableKey, total: records.length, added, updated };
}

// ============================================
// 判断调用者是否教练
// ============================================
async function isCoach(openid) {
  try {
    const r = await db.collection('users').where({ openid }).limit(1).get();
    if (r.data.length === 0) return true; // 开发期兜底：查不到不拦截
    return r.data[0].role === 'coach';
  } catch (e) {
    return true;
  }
}

// ============================================
// 主入口
// ============================================
exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const action = event.action || 'listMembers';

  try {
    // ---------- 读取类：不需要飞书凭据，直接读云数据库 ----------
    if (action === 'listMembers') {
      const keyword = event.keyword || '';
      let query = {};
      if (keyword) {
        query = _.or([
          { name: db.RegExp({ regexp: keyword, options: 'i' }) },
          { memberNo: db.RegExp({ regexp: keyword, options: 'i' }) }
        ]);
      }

      const members = await db.collection(COLLECTIONS.members)
        .where(query)
        .orderBy('memberNo', 'asc')
        .limit(100)
        .get();

      // 补体测统计
      const tests = await db.collection(COLLECTIONS.bodyTests).limit(500).get();
      const statMap = {};
      tests.data.forEach((t) => {
        const k = t.memberRecordId;
        if (!k) return;
        if (!statMap[k]) statMap[k] = { count: 0, latest: null, first: null };
        statMap[k].count++;
        if (!statMap[k].latest || (t.dateTs || 0) > (statMap[k].latest.dateTs || 0)) statMap[k].latest = t;
        if (!statMap[k].first || (t.dateTs || 0) < (statMap[k].first.dateTs || 0)) statMap[k].first = t;
      });

      const result = members.data.map((m) => {
        const st = statMap[m.recordId] || { count: 0, latest: null, first: null };
        const latest = st.latest;
        const first = st.first;
        return {
          _id: m._id,
          recordId: m.recordId,
          memberNo: m.memberNo,
          name: m.name,
          status: m.status,
          statusRaw: m.statusRaw,
          gender: m.gender,
          age: m.age,
          phone: m.phone,
          goals: m.goals || [],
          goalsText: (m.goals || []).join(' · '),
          healthFlag: m.healthFlag || '',
          joinDate: m.joinDate || '',
          testCount: st.count,
          latestWeight: latest ? latest.weight : 0,
          latestFatRate: latest ? latest.bodyFatRate : 0,
          latestTestDate: latest ? latest.date : '',
          weightDelta: (latest && first && latest.weight && first.weight)
            ? Math.round((latest.weight - first.weight) * 10) / 10 : 0
        };
      });

      return { success: true, data: result };
    }

    // ---------- 会员详情：档案 + 体测历史 ----------
    if (action === 'memberDetail') {
      const { recordId } = event;
      if (!recordId) return { success: false, message: '缺少 recordId' };

      const mRes = await db.collection(COLLECTIONS.members).where({ recordId }).limit(1).get();
      if (mRes.data.length === 0) return { success: false, message: '会员不存在' };
      const member = mRes.data[0];

      const tRes = await db.collection(COLLECTIONS.bodyTests)
        .where({ memberRecordId: recordId })
        .limit(100)
        .get();

      // 按日期升序（体测表不保证有序）
      const tests = tRes.data
        .filter((t) => t.dateTs)
        .sort((a, b) => a.dateTs - b.dateTs);

      return {
        success: true,
        data: {
          member: {
            recordId: member.recordId,
            memberNo: member.memberNo,
            name: member.name,
            statusRaw: member.statusRaw,
            gender: member.gender,
            age: member.age,
            phone: member.phone,
            goals: member.goals || [],
            healthFlag: member.healthFlag || '',
            joinDate: member.joinDate || '',
            note: member.note || ''
          },
          tests: tests,
          testCount: tests.length
        }
      };
    }

    // ---------- 微信用户 <-> 飞书会员 绑定（教练操作） ----------
    if (action === 'bind') {
      const { recordId, wxOpenid } = event;
      if (!recordId || !wxOpenid) return { success: false, message: '缺少 recordId 或 wxOpenid' };

      const exist = await db.collection('fs_bindings').where({ wxOpenid }).limit(1).get();
      const data = { wxOpenid, memberRecordId: recordId, updatedAt: db.serverDate() };
      if (exist.data.length > 0) {
        await db.collection('fs_bindings').doc(exist.data[0]._id).update({ data });
      } else {
        await db.collection('fs_bindings').add({
          data: Object.assign({}, data, { createdAt: db.serverDate() })
        });
      }
      return { success: true, message: '绑定成功' };
    }

    if (action === 'unbind') {
      const { wxOpenid } = event;
      if (!wxOpenid) return { success: false, message: '缺少 wxOpenid' };
      const exist = await db.collection('fs_bindings').where({ wxOpenid }).limit(1).get();
      if (exist.data.length > 0) {
        await db.collection('fs_bindings').doc(exist.data[0]._id).remove();
      }
      return { success: true, message: '已解绑' };
    }

    if (action === 'listBindings') {
      const res = await db.collection('fs_bindings').limit(200).get();
      return { success: true, data: res.data };
    }

    // ---------- 待绑定的微信用户候选（教练在会员详情里指派） ----------
    if (action === 'listCandidates') {
      const users = await db.collection('users').limit(100).get();
      const binds = await db.collection('fs_bindings').limit(200).get();
      const boundMap = {};
      binds.data.forEach((b) => { boundMap[b.wxOpenid] = b.memberRecordId; });

      const list = users.data.map((u) => ({
        openid: u.openid,
        nickName: u.nickName || '未设置昵称',
        avatar: u.avatar || '',
        role: u.role || '',
        bound: !!boundMap[u.openid],
        boundTo: boundMap[u.openid] || ''
      }));

      return { success: true, data: list };
    }

    // 当前微信用户查自己绑定的会员
    if (action === 'myBind') {
      const res = await db.collection('fs_bindings').where({ wxOpenid: OPENID }).limit(1).get();
      if (res.data.length === 0) return { success: true, data: null };
      const bind = res.data[0];
      const m = await db.collection(COLLECTIONS.members).where({ recordId: bind.memberRecordId }).limit(1).get();
      return { success: true, data: { binding: bind, member: m.data[0] || null } };
    }

    // ---------- 同步类：需要飞书凭据 ----------
    const syncActions = ['syncMembers', 'syncBodyTests', 'syncAll', 'syncTraining', 'syncDiet', 'syncPlans'];
    if (syncActions.indexOf(action) >= 0) {
      if (!(await isCoach(OPENID))) {
        return { success: false, message: '仅教练可触发同步' };
      }

      const token = await getTenantToken();
      const jobs = [];

      if (action === 'syncMembers' || action === 'syncAll') jobs.push(syncOneTable(token, 'members'));
      if (action === 'syncBodyTests' || action === 'syncAll') jobs.push(syncOneTable(token, 'bodyTests'));
      if (action === 'syncTraining' || action === 'syncAll') jobs.push(syncOneTable(token, 'trainingLogs'));
      if (action === 'syncDiet' || action === 'syncAll') jobs.push(syncOneTable(token, 'dietLogs'));
      if (action === 'syncPlans' || action === 'syncAll') jobs.push(syncOneTable(token, 'stagePlans'));

      const results = [];
      for (const j of jobs) {
        results.push(await j);
      }

      return { success: true, data: { synced: results, at: new Date().toISOString() } };
    }

    return { success: false, message: '未知的 action: ' + action };
  } catch (err) {
    console.error('feishuSync 错误:', err);
    return { success: false, message: err.message || '同步失败' };
  }
};
