// pages/phase/phase.js — 教练端：阶段方案列表（整个阶段的大方案、实现预期、注意事项）
const { api } = require('../../utils/cloud')
const { isLoggedIn, isCoach } = require('../../utils/auth')
const { getGoalLabel } = require('../../utils/format')

const TABS = [
  { label: '进行中', value: 'active' },
  { label: '草稿箱', value: 'draft' },
  { label: '已结束', value: 'archived' }
]
// 会员端只读：看不到草稿，只有进行中 / 已结束
const MEMBER_TABS = [
  { label: '进行中', value: 'active' },
  { label: '已结束', value: 'archived' }
]

function parseDate(value) {
  if (!value) return null
  const d = new Date(String(value).slice(0, 10) + 'T00:00:00Z')
  return isNaN(d.getTime()) ? null : d
}

function calcWeeks(startDate, endDate) {
  const s = parseDate(startDate)
  const e = parseDate(endDate)
  if (!s || !e || e < s) return 0
  return Math.max(1, Math.ceil((e.getTime() - s.getTime()) / (7 * 86400000)))
}

function periodText(p) {
  const s = p.startDate || ''
  const e = p.endDate || ''
  if (!s && !e) return ''
  const weeks = calcWeeks(s, e)
  if (s && e) return `${s} ~ ${e}${weeks ? ' · ' + weeks + ' 周' : ''}`
  return s ? `${s} 开始` : `至 ${e}`
}

function statusTextOf(p) {
  if (p.status === 'active') return '进行中'
  if (p.status === 'draft') return '草稿'
  return p.statusRaw || '已结束'
}

Page({
  data: {
    tabs: TABS,
    activeTab: 'active',
    plans: [],
    loading: true,
    isLoggedIn: false,
    isCoach: false,
    publishingId: '',
    expandedId: ''
  },

  onLoad(options = {}) {
    const coach = isCoach()
    const tabs = coach ? TABS : MEMBER_TABS
    const tab = tabs.some(t => t.value === options.tab) ? options.tab : 'active'
    this.setData({ tabs, activeTab: tab })
  },

  onShow() {
    this.setData({ isLoggedIn: isLoggedIn(), isCoach: isCoach() })
    this.loadPlans()
  },

  async loadPlans() {
    const coach = isCoach()
    if (!isLoggedIn()) {
      this.setData({ plans: [], loading: false })
      return
    }
    this.setData({ isCoach: coach, tabs: coach ? TABS : MEMBER_TABS })
    try {
      this.setData({ loading: true })
      const [list, members] = await Promise.all([
        api.getPlan({ planType: 'phase', status: this.data.activeTab, limit: 200 }),
        coach ? api.listMembers().catch(() => []) : Promise.resolve([])
      ])
      const memberNames = {}
      for (const m of (members || [])) memberNames[m._id || m.recordId] = m.name || ''
      const plans = (list || []).map(p => ({
        ...p,
        memberName: memberNames[p.memberId] || p.memberName || '',
        goalText: p.goal ? getGoalLabel(p.goal) : '',
        periodText: periodText(p),
        statusText: statusTextOf(p),
        expectation: String(p.expectation || '').trim(),
        precautions: String(p.precautions || '').trim(),
        description: String(p.description || '').trim()
      }))
      this.setData({ plans, loading: false })
    } catch (err) {
      console.error('loadPhases:', err)
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  onTabTap(e) {
    const { value } = e.currentTarget.dataset
    if (value === this.data.activeTab) return
    this.setData({ activeTab: value })
    this.loadPlans()
  },

  onLoginTap() {
    wx.switchTab({ url: '/pages/profile/profile' })
  },

  onCreatePhase() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (!isCoach()) return
    wx.navigateTo({ url: '/pages/phase-edit/phase-edit' })
  },

  onPhaseTap(e) {
    const { id } = e.currentTarget.dataset
    if (!this.data.isCoach) {
      // 会员端只读：点卡片展开 / 收起完整方案
      this.setData({ expandedId: this.data.expandedId === id ? '' : id })
      return
    }
    wx.navigateTo({ url: `/pages/phase-edit/phase-edit?id=${id}` })
  },

  onPublish(e) {
    const { id, name } = e.currentTarget.dataset
    if (this.data.publishingId) return
    wx.showModal({
      title: '发布阶段方案',
      content: `发布「${name || '该方案'}」后，会员端将看到这份阶段方案为「进行中」；该会员原进行中的阶段方案会自动结束。确定发布吗？`,
      confirmText: '确认发布',
      success: async (res) => {
        if (!res.confirm) return
        try {
          this.setData({ publishingId: id })
          await api.createPlan({ action: 'publish', planId: id })
          wx.showToast({ title: '已发布给会员', icon: 'success' })
          await this.loadPlans()
        } catch (err) {
          wx.showToast({ title: err.message || '发布失败', icon: 'none' })
        } finally {
          this.setData({ publishingId: '' })
        }
      },
      fail: () => wx.showToast({ title: '操作未完成，请重试', icon: 'none' })
    })
  },

  onArchive(e) {
    const { id, name } = e.currentTarget.dataset
    wx.showModal({
      title: '结束阶段方案',
      content: `结束后「${name || '该阶段方案'}」会移到「已结束」，会员端不再显示为进行中。确定结束吗？`,
      confirmText: '结束阶段',
      confirmColor: '#e05454',
      success: async (res) => {
        if (!res.confirm) return
        wx.showLoading({ title: '处理中...', mask: true })
        try {
          await api.createPlan({ action: 'archive', planId: id })
          wx.hideLoading()
          wx.showToast({ title: '阶段已结束', icon: 'success' })
          await this.loadPlans()
        } catch (err) {
          wx.hideLoading()
          wx.showToast({ title: err.message || '操作失败', icon: 'none' })
        }
      },
      fail: () => wx.showToast({ title: '操作未完成，请重试', icon: 'none' })
    })
  },

  onDelete(e) {
    const { id } = e.currentTarget.dataset
    wx.showModal({
      title: '删除草稿',
      content: '确定删除这份阶段方案草稿吗？删除后不可恢复。',
      confirmText: '删除',
      confirmColor: '#e05454',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await api.createPlan({ action: 'delete', planId: id })
          wx.showToast({ title: '已删除', icon: 'success' })
          await this.loadPlans()
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' })
        }
      }
    })
  },

  onPullDownRefresh() {
    this.loadPlans().then(() => wx.stopPullDownRefresh())
  }
})
