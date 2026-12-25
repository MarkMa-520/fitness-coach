// pages/plan/plan.js
const { api } = require('../../utils/cloud')
const { isLoggedIn, isCoach } = require('../../utils/auth')
const { formatDuration, formatDate, getDifficultyLabel, getGoalLabel } = require('../../utils/format')

const COACH_TABS = [
  { label: '草稿箱', value: 'draft' },
  { label: '进行中', value: 'active' },
  { label: '已完成', value: 'completed' }
]
const MEMBER_TABS = [
  { label: '进行中', value: 'active' },
  { label: '已完成', value: 'completed' }
]

Page({
  data: {
    plans: [],
    loading: true,
    activeTab: 'active',
    tabs: MEMBER_TABS,
    isCoach: false,
    isLoggedIn: false,
    memberId: '',
    publishingId: ''
  },

  onLoad(options) {
    const coach = isCoach()
    const tabs = coach ? COACH_TABS : MEMBER_TABS
    const defaultTab = coach ? 'draft' : 'active'
    const targetTab = (options.tab && tabs.some(t => t.value === options.tab)) ? options.tab : defaultTab
    this.setData({
      isCoach: coach,
      isLoggedIn: isLoggedIn(),
      memberId: options.memberId || '',
      tabs,
      activeTab: targetTab
    })
    this.updateTitle(targetTab)
  },

  onShow() {
    this.setData({ isLoggedIn: isLoggedIn() })
    this.loadPlans()
  },

  updateTitle(tab) {
    const title = this.data.isCoach
      ? (tab === 'draft' ? '日常计划草稿' : '日常训练计划')
      : '训练计划'
    wx.setNavigationBarTitle({ title })
  },

  async loadPlans() {
    const loggedIn = isLoggedIn()
    this.setData({ isLoggedIn: loggedIn })
    if (!loggedIn) {
      this.setData({ plans: [], loading: false })
      return
    }
    try {
      this.setData({ loading: true })
      const params = { status: this.data.activeTab }
      if (this.data.memberId) params.memberId = this.data.memberId
      if (this.data.isCoach && this.data.activeTab === 'completed') params.includeArchived = true
      const [data, members] = await Promise.all([
        api.getPlan(params),
        this.data.isCoach ? api.listMembers().catch(() => []) : Promise.resolve([])
      ])
      const memberNames = {}
      for (const m of (members || [])) memberNames[m._id || m.id] = m.name || ''
      const plans = (data || []).map(p => {
        const completedDate = p.completedAt ? formatDate(new Date(p.completedAt)) : (p.lastCheckinDate || '')
        let statusNote = ''
        if (p.completedByMember) {
          statusNote = this.data.isCoach
            ? `会员已完成训练打卡${completedDate ? ' · ' + completedDate : ''}`
            : `已完成打卡${completedDate ? ' · ' + completedDate : ''}`
        } else if (p.status === 'archived') {
          statusNote = '已被新计划替换归档'
        }
        return {
          ...p,
          statusNote,
          memberName: memberNames[p.memberId] || '',
          difficultyLabel: getDifficultyLabel(p.difficulty),
          goalLabel: getGoalLabel(p.goal),
          durationText: formatDuration(p.duration),
          exerciseCount: (p.exercises || (p.days && p.days[0] && p.days[0].exercises) || []).length
        }
      })
      this.setData({ plans, loading: false })
      this.updateTitle(this.data.activeTab)
    } catch (err) {
      console.error('loadPlans:', err)
      this.setData({ loading: false })
    }
  },

  onLoginTap() {
    wx.switchTab({ url: '/pages/profile/profile' })
  },

  onTabTap(e) {
    const { value } = e.currentTarget.dataset
    this.setData({ activeTab: value })
    this.loadPlans()
  },

  onPlanTap(e) {
    const { id } = e.currentTarget.dataset
    if (this.data.isCoach) {
      wx.navigateTo({ url: `/pages/plan-edit/plan-edit?id=${id}` })
      return
    }
    this.showPlanDetail(id)
  },

  onViewDetail(e) {
    const { id } = e.currentTarget.dataset
    this.showPlanDetail(id)
  },

  showPlanDetail(id) {
    const plan = this.data.plans.find(p => p._id === id)
    if (!plan) return
    const exercises = (plan.exercises || (plan.days && plan.days[0] && plan.days[0].exercises) || [])
    const lines = exercises.map((ex, i) => {
      const load = ex.weight || ex.rm
      return `${i + 1}. ${ex.name} ${ex.sets}组×${ex.reps}次${ex.rest ? ' 休息' + ex.rest + '秒' : ''}${load ? ' · ' + load : ''}`
    }).join('\n')
    wx.showModal({
      title: plan.name || '训练计划',
      content: `${plan.description || ''}\n\n${lines || '暂无动作'}`,
      showCancel: false
    })
  },

  onPublish(e) {
    const { id, name } = e.currentTarget.dataset
    wx.showModal({
      title: '发布计划',
      content: `发布「${name || '该计划'}」后，会员端「进行中」将立即看到这份计划，该会员原进行中计划自动归档。确定发布吗？`,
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
      }
    })
  },

  onDeletePlan(e) {
    const { id } = e.currentTarget.dataset
    wx.showModal({
      title: '删除草稿',
      content: '确定删除这份草稿计划吗？删除后不可恢复。',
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

  onCreatePlan() {
    if (!isLoggedIn()) {
      wx.showModal({ title: '提示', content: '请先登录', showCancel: false })
      return
    }
    if (!this.data.isCoach) return
    if (!this.data.memberId) {
      wx.showToast({ title: '请先从会员管理选择会员', icon: 'none' })
      return setTimeout(() => wx.navigateTo({ url: '/pages/coach/coach' }), 800)
    }
    wx.navigateTo({ url: `/pages/plan-edit/plan-edit?memberId=${this.data.memberId}` })
  },

  onStartWorkout(e) {
    const { id } = (e && e.currentTarget && e.currentTarget.dataset) || {}
    const plan = this.data.plans.find(p => p._id === id)
    if (!plan) {
      wx.navigateTo({ url: '/pages/workout-data/workout-data' })
      return
    }
    const duration = plan.duration || ''
    wx.navigateTo({
      url: `/pages/workout-data/workout-data?planId=${encodeURIComponent(plan._id)}&name=${encodeURIComponent(plan.name || '今日训练')}&duration=${encodeURIComponent(duration)}`
    })
  },

  onPullDownRefresh() {
    this.loadPlans().then(() => {
      wx.stopPullDownRefresh()
    })
  }
})
