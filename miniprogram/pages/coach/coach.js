// pages/coach/coach.js
// 教练端会员列表 —— 独立维护在小程序云数据库中
const { api } = require('../../utils/cloud')
const { isLoggedIn } = require('../../utils/auth')

Page({
  data: {
    members: [],
    filteredMembers: [],
    loading: true,
    syncing: false,
    keyword: '',
    stats: {
      total: 0,
      active: 0,
      tests: 0,
      lastSyncText: ''
    }
  },

  onLoad() {
    if (!isLoggedIn()) {
      wx.showModal({
        title: '提示',
        content: '请先登录',
        showCancel: false,
        success: () => wx.navigateBack()
      })
      return
    }
  },

  onShow() {
    if (isLoggedIn()) {
      this.loadMembers()
    }
  },

  async loadMembers() {
    try {
      this.setData({ loading: true })
      const list = await api.feishu({ action: 'listMembers' })
      const members = (list || []).map(m => ({
        ...m,
        initial: (m.name || '?').slice(0, 1),
        statusClass: m.status === 'active' ? 'active' : 'inactive',
        weightDeltaText: m.weightDelta > 0
          ? '+' + m.weightDelta
          : (m.weightDelta < 0 ? String(m.weightDelta) : '0'),
        weightDeltaClass: m.weightDelta > 0 ? 'up' : (m.weightDelta < 0 ? 'down' : 'flat'),
        latestText: m.latestTestDate
          ? m.latestTestDate + ' · ' + m.latestWeight + 'kg'
          : '暂无体测'
      }))

      const active = members.filter(m => m.status === 'active').length
      const tests = members.reduce((s, m) => s + (m.testCount || 0), 0)

      this.setData({
        members,
        filteredMembers: members,
        stats: {
          total: members.length,
          active,
          tests,
          lastSyncText: ''
        },
        loading: false
      })
    } catch (err) {
      console.error('loadMembers:', err)
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  onAddMemberTap() {
    wx.navigateTo({ url: '/pages/member-edit/member-edit' })
  },
  onImportTap() {
    wx.navigateTo({ url: '/pages/data-import/data-import' })
  },

  onCopyBindCode(e) {
    const code = e.currentTarget.dataset.code
    if (!code) return wx.showToast({ title: '绑定码尚未生成', icon: 'none' })
    wx.setClipboardData({
      data: code,
      success: () => wx.showToast({ title: '绑定码已复制', icon: 'success' })
    })
  },

  onSearch(e) {
    const keyword = e.detail.value || ''
    this.setData({ keyword })
    this.filterMembers()
  },

  onClearSearch() {
    this.setData({ keyword: '' })
    this.filterMembers()
  },

  filterMembers() {
    const { members, keyword } = this.data
    if (!keyword) {
      this.setData({ filteredMembers: members })
      return
    }
    const kw = keyword.toLowerCase()
    const filtered = members.filter(m =>
      (m.name || '').toLowerCase().includes(kw) ||
      (m.memberNo || '').toLowerCase().includes(kw) ||
      (m.phone || '').includes(kw)
    )
    this.setData({ filteredMembers: filtered })
  },

  onMemberTap(e) {
    const { recordId } = e.currentTarget.dataset
    if (!recordId) return
    wx.navigateTo({ url: `/pages/member-detail/member-detail?recordId=${recordId}` })
  },

  onInboxTap() {
    wx.navigateTo({ url: '/pages/assessment-inbox/assessment-inbox' })
  },

  onPhasesTap() {
    wx.navigateTo({ url: '/pages/phase/phase?tab=active' })
  },

  onDraftPlansTap() {
    wx.navigateTo({ url: '/pages/plan/plan?tab=draft' })
  },

  onUploadForMember(e) {
    const { recordId, name } = e.currentTarget.dataset
    wx.navigateTo({ url: `/pages/assessment-upload/assessment-upload?memberName=${encodeURIComponent(name || '')}&memberRecordId=${recordId || ''}` })
  },

  onPullDownRefresh() {
    this.loadMembers().then(() => wx.stopPullDownRefresh())
  }
})
