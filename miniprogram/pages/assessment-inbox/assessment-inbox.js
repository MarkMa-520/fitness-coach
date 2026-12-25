const { api, withTimeout } = require('../../utils/cloud')
const { isLoggedIn, isCoach } = require('../../utils/auth')
const { markReviewsRead } = require('../../utils/notify')

function todayStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

Page({
  data: {
    isCoach: false,
    today: '',
    filterDate: '',
    records: [],
    filteredRecords: [],
    loading: true,
    previewUrls: [],
    currentIndex: 0,
    reviewId: '',
    reviewNote: ''
  },

  onLoad() {
    this.setData({ isCoach: isCoach(), today: todayStr() })
  },

  onShow() {
    if (!isLoggedIn()) {
      this.setData({ loading: false })
      return
    }
    this.loadRecords()
  },

  async loadRecords() {
    this.setData({ loading: true })
    try {
      const records = this.data.isCoach
        ? await api.assessmentUploads({ action: 'listCoach', page: 1, pageSize: 365 })
        : await api.assessmentUploads({ action: 'listMine' })
      // 会员查看体测单时，把教练对体测单的点评记为已读
      if (!this.data.isCoach) markReviewsRead('upload', records || [])
      const ids = (records || []).map(r => r.fileID)
        .filter(id => id && !String(id).startsWith('data:'))
      let urlMap = {}
      if (ids.length) {
        try {
          urlMap = await api.resolveFiles(ids)
        } catch (e) {
          console.error('resolveFiles:', e)
        }
      }
      const list = (records || []).map(r => ({
        ...r,
        dayText: String(r.testDate || '').slice(0, 10) || String(r.createdAt || '').slice(0, 10),
        imageUrl: (r.fileID && String(r.fileID).startsWith('data:')) ? r.fileID : (urlMap[r.fileID] || '')
      }))
      const filterDate = this.data.filterDate
      this.setData({
        records: list,
        filteredRecords: filterDate ? list.filter(item => item.dayText === filterDate) : list,
        loading: false
      })
    } catch (err) {
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  onPreview(e) {
    const { id } = e.currentTarget.dataset
    const records = this.data.records
    const record = records.find(item => item._id === id)
    if (!record || !record.imageUrl) return wx.showToast({ title: '图片加载失败，请刷新重试', icon: 'none' })
    const urls = records.filter(r => r.imageUrl).map(r => r.imageUrl)
    const current = record.imageUrl
    if (String(current).indexOf('data:') === 0) {
      try {
        const base64 = current.split(',')[1]
        const tempPath = `${wx.env.USER_DATA_PATH}/assessment-${Date.now()}.jpg`
        wx.getFileSystemManager().writeFileSync(tempPath, base64, 'base64')
        wx.previewImage({ current: tempPath, urls: [tempPath] })
      } catch (err) {
        wx.showToast({ title: '图片预览失败', icon: 'none' })
      }
      return
    }
    wx.previewImage({ current, urls })
  },

  onDelete(e) {
    const { id } = e.currentTarget.dataset
    if (!id) return
    wx.showModal({
      title: '删除这张体测单？',
      content: '删除后教练端也将不再显示这张体测单，且无法恢复。',
      confirmText: '删除',
      confirmColor: '#D32F2F',
      success: async (res) => {
        if (!res.confirm) return
        try {
          wx.showLoading({ title: '删除中', mask: true })
          await withTimeout(api.assessmentUploads({ action: 'delete', id }), 20000, '删除超时，请检查网络后重试')
          wx.hideLoading()
          await this.loadRecords()
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (err) {
          wx.hideLoading()
          console.error('assessment upload delete failed:', err)
          wx.showModal({ title: '删除失败', content: (err && err.message) || '请重试', showCancel: false })
        }
      }
    })
  },

  onReview(e) {
    const { id } = e.currentTarget.dataset
    const item = (this.data.records || []).find(record => record._id === id) || {}
    this.setData({ reviewId: id, reviewNote: item.reviewNote || '' })
  },

  onEnterAssessment(e) {
    const memberId = e.currentTarget.dataset.memberId
    if (!memberId) return
    wx.navigateTo({ url: `/pages/assessment-edit/assessment-edit?memberId=${memberId}` })
  },

  onNoteInput(e) { this.setData({ reviewNote: e.detail.value }) },
  noop() {},
  closeReview() { this.setData({ reviewId: '', reviewNote: '' }) },

  async confirmReview(e) {
    const status = e.currentTarget.dataset.status
    try {
      wx.showLoading({ title: '保存中', mask: true })
      await api.assessmentUploads({
        action: 'review',
        id: this.data.reviewId,
        status,
        reviewNote: this.data.reviewNote
      })
      wx.hideLoading()
      this.closeReview()
      await this.loadRecords()
      wx.showToast({ title: status === 'reviewed' ? '已标记已查看' : '已恢复待查看', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },

  onFilterDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    this.setData({
      filterDate: value,
      filteredRecords: this.data.records.filter(item => item.dayText === value)
    })
  },

  clearFilterDate() {
    this.setData({ filterDate: '', filteredRecords: this.data.records })
  },

  onPullDownRefresh() {
    this.loadRecords().then(() => wx.stopPullDownRefresh())
  }
})
