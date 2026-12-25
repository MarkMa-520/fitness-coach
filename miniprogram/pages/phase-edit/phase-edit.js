// pages/phase-edit/phase-edit.js — 教练端：新建 / 编辑阶段方案
const { api } = require('../../utils/cloud')
const { isLoggedIn, isCoach } = require('../../utils/auth')
const { GOALS } = require('../../utils/constants')

function emptyPlan() {
  return { name: '', goal: '', startDate: '', endDate: '', expectation: '', precautions: '', description: '', status: 'draft' }
}

function calcWeeks(startDate, endDate) {
  if (!startDate || !endDate) return 0
  const s = new Date(String(startDate).slice(0, 10) + 'T00:00:00Z')
  const e = new Date(String(endDate).slice(0, 10) + 'T00:00:00Z')
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0
  return Math.max(1, Math.ceil((e.getTime() - s.getTime()) / (7 * 86400000)))
}

Page({
  data: {
    isEdit: false,
    planId: '',
    memberId: '',
    memberName: '',
    memberIndex: -1,
    members: [],
    plan: emptyPlan(),
    goalOptions: [],
    weekText: '',
    loading: false,
    saving: false
  },

  onLoad(options = {}) {
    const goalOptions = Object.values(GOALS).map(g => ({ label: g.label, value: g.value, active: false }))
    this.setData({
      goalOptions,
      isEdit: !!options.id,
      planId: options.id || '',
      memberId: options.memberId || ''
    })
    this.init()
  },

  async init() {
    if (!isLoggedIn() || !isCoach()) {
      wx.showToast({ title: '仅教练可以管理阶段方案', icon: 'none' })
      return setTimeout(() => wx.navigateBack(), 900)
    }
    try {
      this.setData({ loading: true })
      const members = await api.listMembers().catch(() => [])
      const list = (members || []).map(m => ({ id: m._id || m.recordId, name: m.name || '未命名会员' }))
      this.setData({ members: list })
      if (this.data.isEdit) {
        await this.loadPhase()
      } else {
        if (this.data.memberId) {
          const idx = list.findIndex(m => m.id === this.data.memberId)
          this.setData({
            memberIndex: idx,
            memberName: idx >= 0 ? list[idx].name : ''
          })
        }
        this.updateGoalOptions()
      }
    } finally {
      this.setData({ loading: false })
    }
  },

  async loadPhase() {
    try {
      const p = await api.getPlan({ action: 'detail', planId: this.data.planId })
      if (!p) throw new Error('阶段方案不存在或无权查看')
      const members = this.data.members || []
      const idx = members.findIndex(m => m.id === p.memberId)
      const plan = {
        name: p.name || p.title || '',
        goal: p.goal || '',
        startDate: p.startDate || '',
        endDate: p.endDate || '',
        expectation: p.expectation || '',
        precautions: p.precautions || '',
        description: p.description || '',
        status: p.status || 'draft'
      }
      this.setData({
        plan,
        memberId: p.memberId || '',
        memberName: idx >= 0 ? members[idx].name : (p.memberName || ''),
        memberIndex: idx
      })
      this.updateGoalOptions()
      this.updateWeekText()
      wx.setNavigationBarTitle({ title: '编辑阶段方案' })
    } catch (err) {
      console.error('loadPhase:', err)
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  updateGoalOptions() {
    const goal = this.data.plan.goal
    this.setData({
      goalOptions: this.data.goalOptions.map(g => ({ ...g, active: g.value === goal }))
    })
  },

  updateWeekText() {
    const { startDate, endDate } = this.data.plan
    const weeks = calcWeeks(startDate, endDate)
    this.setData({ weekText: weeks ? `共 ${weeks} 周` : '' })
  },

  onNameInput(e) {
    this.setData({ 'plan.name': e.detail.value })
  },

  onMemberChange(e) {
    if (this.data.isEdit) return
    const idx = Number(e.detail.value)
    const member = this.data.members[idx]
    if (!member) return
    this.setData({ memberId: member.id, memberIndex: idx, memberName: member.name })
  },

  onGoalTap(e) {
    const { value } = e.currentTarget.dataset
    this.setData({ 'plan.goal': this.data.plan.goal === value ? '' : value })
    this.updateGoalOptions()
  },

  onStartDateChange(e) {
    const startDate = e.detail.value
    const patch = { 'plan.startDate': startDate }
    if (this.data.plan.endDate && this.data.plan.endDate < startDate) patch['plan.endDate'] = ''
    this.setData(patch)
    this.updateWeekText()
  },

  onEndDateChange(e) {
    this.setData({ 'plan.endDate': e.detail.value })
    this.updateWeekText()
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field
    if (!field) return
    this.setData({ [`plan.${field}`]: e.detail.value })
  },

  async onSave() {
    if (this.data.saving) return
    const { plan, isEdit, planId, memberId } = this.data
    const name = String(plan.name || '').trim()
    if (!name) return wx.showToast({ title: '请填写方案名称', icon: 'none' })
    if (!memberId) return wx.showToast({ title: '请选择方案所属会员', icon: 'none' })
    if (plan.startDate && plan.endDate && plan.endDate < plan.startDate) {
      return wx.showToast({ title: '结束日期不能早于开始日期', icon: 'none' })
    }
    this.setData({ saving: true })
    try {
      const payload = {
        action: isEdit ? 'update' : 'create',
        planType: 'phase',
        name,
        memberId,
        goal: plan.goal || '',
        startDate: plan.startDate || '',
        endDate: plan.endDate || '',
        expectation: String(plan.expectation || '').trim(),
        precautions: String(plan.precautions || '').trim(),
        description: String(plan.description || '').trim()
      }
      if (isEdit) payload.planId = planId
      await api.createPlan(payload)
      this.setData({ saving: false })
      if (isEdit) {
        wx.showToast({ title: '阶段方案已保存', icon: 'success' })
        return setTimeout(() => wx.navigateBack(), 600)
      }
      wx.showModal({
        title: '已保存到草稿箱',
        content: '阶段方案需在草稿箱「发布方案」后，会员端才会看到「进行中」的阶段方案。现在去草稿箱吗？',
        confirmText: '去草稿箱',
        cancelText: '返回',
        success: (res) => {
          if (res.confirm) wx.redirectTo({ url: '/pages/phase/phase?tab=draft' })
          else wx.navigateBack()
        }
      })
    } catch (err) {
      console.error('savePhase:', err)
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  }
})
