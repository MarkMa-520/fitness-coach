const { api } = require('../../utils/cloud')
const { isCoach } = require('../../utils/auth')

Page({
  data: { records: [], images: {}, reviewId: '', reviewNote: '' },
  onLoad() {
    if (!isCoach()) {
      wx.showToast({ title: '仅教练可查看', icon: 'none' })
      return
    }
    this.loadRecords()
  },
  async loadRecords() {
    const records = await api.dietCheckins({ action: 'listCoach', limit: 50 }).catch(() => [])
    const list = records || []
    const ids = list.map(item => item.fileID)
      .filter(id => id && !String(id).startsWith('data:'))
    const urlMap = ids.length ? await api.resolveFiles(ids).catch(() => ({})) : {}
    const images = {}
    for (const item of list) {
      if (item.fileID && String(item.fileID).startsWith('data:')) images[item._id] = item.fileID
      else if (urlMap[item.fileID]) images[item._id] = urlMap[item.fileID]
    }
    this.setData({ records: list, images })
  },
  onReview(e) {
    const id = e.currentTarget.dataset.id
    const item = (this.data.records || []).find(record => record._id === id) || {}
    this.setData({ reviewId: id, reviewNote: item.reviewNote || '' })
  },
  onInput(e) { this.setData({ reviewNote: e.detail.value }) },
  close() { this.setData({ reviewId: '', reviewNote: '' }) },
  noop() {},
  async save() {
    try {
      wx.showLoading({ title: '保存中', mask: true })
      await api.dietCheckins({ action: 'review', id: this.data.reviewId, reviewNote: this.data.reviewNote })
      wx.hideLoading()
      this.close()
      await this.loadRecords()
      wx.showToast({ title: '点评已保存', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },
  onPreview(e) {
    const url = this.data.images[e.currentTarget.dataset.id]
    if (url) wx.previewImage({ current: url, urls: [url] })
  },
  onPullDownRefresh() { this.loadRecords().then(() => wx.stopPullDownRefresh()) }
})
