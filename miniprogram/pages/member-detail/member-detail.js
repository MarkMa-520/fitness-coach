// pages/member-detail/member-detail.js
// 会员档案 + 体测历史（数据源：小程序云数据库）
const { api } = require('../../utils/cloud')

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function formatSleepMinutes(minutes) {
  const m = Number(minutes) || 0
  if (m <= 0) return '—'
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (!h) return `${rest}分钟`
  return rest ? `${h}小时${rest}分钟` : `${h}小时`
}

function sleepQualityClass(q) {
  const n = Number(q) || 0
  if (n >= 8) return 'good'
  if (n >= 6) return 'mid'
  return 'low'
}

Page({
  data: {
    recordId: '',
    loading: true,
    member: null,
    tests: [],
    chart: [],
    hasTrend: false,
    summary: {
      first: null,
      latest: null,
      weightDelta: 0,
      fatDelta: 0,
      muscleDelta: 0
    },
    binding: null,
    sleep: { count: 0, avgDuration: 0, avgQuality: 0, records: [] },
    sleepAvgText: '—',
    sleepLatestText: '—',
    sleepRecords: []
  },

  onLoad(options) {
    const recordId = options.recordId || ''
    if (!recordId) {
      wx.showToast({ title: '缺少会员标识', icon: 'none' })
      setTimeout(() => wx.navigateBack(), 1200)
      return
    }
    this.setData({ recordId })
    this.loadDetail(recordId)
  },

  async loadDetail(recordId) {
    try {
      this.setData({ loading: true })
      const data = await api.feishu({ action: 'memberDetail', recordId })
      const member = data.member || {}
      const tests = data.tests || []

      // 趋势图数据
      const weights = tests.map(t => t.weight).filter(w => w > 0)
      const hasTrend = weights.length > 1
      const min = hasTrend ? Math.min.apply(null, weights) : 0
      const max = hasTrend ? Math.max.apply(null, weights) : 0
      const range = (max - min) || 1

      const chart = tests.map((t, i) => {
        const prev = i > 0 ? tests[i - 1] : null
        return {
          date: (t.date || '').slice(5),
          weight: t.weight,
          barHeight: hasTrend ? Math.max(10, Math.round(((t.weight - min) / range) * 100)) : 55,
          delta: prev ? Math.round((t.weight - prev.weight) * 10) / 10 : 0,
          deltaClass: !prev ? 'flat' : (t.weight > prev.weight ? 'up' : (t.weight < prev.weight ? 'down' : 'flat')),
          fatRate: t.bodyFatRate,
          muscle: t.skeletalMuscle,
          healthScore: t.healthScore
        }
      })

      // 首末对比
      const first = tests[0] || null
      const latest = tests[tests.length - 1] || null
      const rd = (a, b) => (a && b) ? Math.round((a - b) * 10) / 10 : 0

      this.setData({
        member: Object.assign({}, member, { initial: (member.name || '?').slice(0, 1) }),
        tests,
        chart,
        hasTrend,
        summary: {
          first,
          latest,
          weightDelta: latest && first ? rd(latest.weight, first.weight) : 0,
          fatDelta: latest && first ? rd(latest.bodyFatRate, first.bodyFatRate) : 0,
          muscleDelta: latest && first ? rd(latest.skeletalMuscle, first.skeletalMuscle) : 0
        },
        loading: false
      })

      this.loadBinding(recordId)
      this.loadSleep(recordId)
    } catch (err) {
      console.error('loadDetail:', err)
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  async loadSleep(recordId) {
    try {
      const data = await api.sleep({ action: 'coachMember', memberId: recordId, limit: 14 })
      const records = (data.records || []).map(item => ({
        ...item,
        durationText: formatSleepMinutes(item.durationMinutes),
        dateLabel: `${item.date || ''} ${
          item.date ? WEEKDAYS[new Date(item.date + 'T00:00:00Z').getUTCDay()] : ''
        }`.trim(),
        qualityClass: sleepQualityClass(item.quality)
      }))
      const latest = data.latest
      this.setData({
        sleep: {
          count: data.count || 0,
          avgDuration: data.avgDuration || 0,
          avgQuality: data.avgQuality || 0,
          records
        },
        sleepAvgText: formatSleepMinutes(data.avgDuration),
        sleepLatestText: latest ? formatSleepMinutes(latest.durationMinutes) : '—',
        sleepRecords: records
      })
    } catch (e) {
      console.error('loadSleep:', e)
    }
  },

  async loadBinding(recordId) {
    try {
      const list = await api.feishu({ action: 'listBindings' })
      const b = (list || []).find(x => x.memberRecordId === recordId)
      this.setData({
        binding: b ? Object.assign({}, b, { shortId: (b.wxOpenid || '').slice(0, 8) }) : null
      })
    } catch (e) {
      console.error('loadBinding:', e)
    }
  },

  // 教练把某个微信用户指派给这个会员
  async onBindTap() {
    const { recordId, binding } = this.data
    if (binding) {
      wx.showModal({
        title: '已绑定',
        content: '当前已绑定微信用户，是否解绑？',
        confirmText: '解绑',
        success: async (r) => {
          if (!r.confirm) return
          try {
            await api.feishu({ action: 'unbind', wxOpenid: binding.wxOpenid })
            this.setData({ binding: null })
            wx.showToast({ title: '已解绑', icon: 'success' })
          } catch (e) {
            wx.showToast({ title: '操作失败', icon: 'none' })
          }
        }
      })
      return
    }

    wx.showLoading({ title: '加载用户...', mask: true })
    try {
      const list = await api.feishu({ action: 'listCandidates' })
      wx.hideLoading()
      const candidates = (list || []).filter(u => !u.bound)
      if (candidates.length === 0) {
        wx.showModal({
          title: '暂无可绑定用户',
          content: '需要会员先在小程序里登录一次，才会出现在这里',
          showCancel: false
        })
        return
      }
      const names = candidates.slice(0, 6).map(u => u.nickName + '（' + (u.role === 'coach' ? '教练' : '会员') + '）')
      wx.showActionSheet({
        itemList: names,
        success: async (res) => {
          const u = candidates[res.tapIndex]
          try {
            await api.feishu({ action: 'bind', recordId, wxOpenid: u.openid })
            this.setData({
              binding: { wxOpenid: u.openid, memberRecordId: recordId, shortId: (u.openid || '').slice(0, 8) }
            })
            wx.showToast({ title: '绑定成功', icon: 'success' })
          } catch (e) {
            wx.showToast({ title: '绑定失败', icon: 'none' })
          }
        }
      })
    } catch (e) {
      wx.hideLoading()
      console.error('candidates:', e)
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  onTestTap(e) {
    const { idx } = e.currentTarget.dataset
    const t = this.data.tests[idx]
    if (!t) return
    const lines = [
      '日期：' + (t.date || '-'),
      '体重：' + (t.weight || '-') + ' kg',
      '体脂率：' + (t.bodyFatRate || '-') + ' %',
      '骨骼肌：' + (t.skeletalMuscle || '-') + ' kg',
      '腰臀比：' + (t.waistHipRatio || '-'),
      '健康评分：' + (t.healthScore || '-')
    ]
    wx.showModal({
      title: t.testNo || '体测详情',
      content: lines.join('\n'),
      showCancel: false
    })
  },

  onCreatePlan() {
    wx.navigateTo({ url: `/pages/plan-edit/plan-edit?memberId=${this.data.recordId}` })
  },

  onCreatePhase() {
    wx.navigateTo({ url: `/pages/phase-edit/phase-edit?memberId=${this.data.recordId}` })
  },

  onEnterAssessment() {
    wx.navigateTo({ url: `/pages/assessment-edit/assessment-edit?memberId=${this.data.recordId}` })
  },

  onCopyBindCode() {
    const code = this.data.member && this.data.member.bindCode
    if (!code) return
    wx.setClipboardData({ data: code })
    wx.showToast({ title: '绑定码已复制', icon: 'success' })
  },

  onCopyPhone() {
    const phone = this.data.member && this.data.member.phone
    if (!phone) return
    wx.setClipboardData({ data: phone })
  }
})
