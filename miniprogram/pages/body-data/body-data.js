const { api } = require('../../utils/cloud')
const { requireLogin, isLoggedIn, isCoach } = require('../../utils/auth')
const { markReviewsRead } = require('../../utils/notify')
const { buildBodySummaries } = require('../../utils/body-metrics')

function todayStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

Page({
  data: {
    loading: true,
    isLoggedIn: false,
    loadError: '',
    today: '',
    filterDate: '',
    records: [],
    filteredRecords: [],
    metrics: {},
    latestDate: '',
    feedback: '',
    hasData: false
  },

  onLoad() {
    this.setData({ today: todayStr() })
  },

  onShow() {
    this.loadData()
  },

  async loadData() {
    if (!isLoggedIn()) {
      this.setData({ loading: false, isLoggedIn: false, loadError: '', records: [], hasData: false })
      return
    }
    if (isCoach()) {
      wx.showToast({ title: '身体数据仅会员可查看', icon: 'none' })
      this.setData({ loading: false, isLoggedIn: false, loadError: '', records: [], hasData: false })
      return
    }
    this.setData({ loading: true, isLoggedIn: true, loadError: '' })
    try {
      let records = await api.bodyData()
      if (!Array.isArray(records)) throw new Error('身体数据格式异常')
      records = records.filter(item => item && item._id).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      // 会员查看身体数据时，把已有体测点评记为已读
      markReviewsRead('assessment', records)
      const metrics = buildBodySummaries(records)
      const latest = records[0] || {}
      const filterDate = this.data.filterDate
      this.setData({
        records,
        filteredRecords: filterDate ? records.filter(item => item.date === filterDate) : records,
        metrics,
        latestDate: latest.date || '',
        feedback: (latest.reviewed === true && (latest.coachFeedback || latest.feedback)) || '',
        hasData: records.length > 0,
        loading: false
      })
    } catch (err) {
      console.error('load body data:', err)
      this.setData({ loading: false, loadError: err.message || '身体数据加载失败', records: [], hasData: false })
      wx.showToast({ title: err.message || '身体数据加载失败', icon: 'none' })
    }
  },

  onMetricTap(e) {
    const { key } = e.currentTarget.dataset
    wx.navigateTo({ url: `/pages/metric-detail/metric-detail?metric=${key}` })
  },

  onUpdateAssessment() {
    wx.navigateTo({ url: '/pages/assessment-upload/assessment-upload' })
  },

  onLoginTap() {
    wx.navigateTo({ url: '/pages/profile/profile' })
  },

  onPullDownRefresh() {
    this.loadData().then(() => wx.stopPullDownRefresh())
  },

  onFilterDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    this.setData({
      filterDate: value,
      filteredRecords: this.data.records.filter(item => item.date === value)
    })
  },

  clearFilterDate() {
    this.setData({ filterDate: '', filteredRecords: this.data.records })
  }
})
