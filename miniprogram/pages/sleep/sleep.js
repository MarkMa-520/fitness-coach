// pages/sleep/sleep.js
const { api } = require('../../utils/cloud')
const { isLoggedIn } = require('../../utils/auth')

function calcMinutes(bedTime, wakeTime) {
  const [bh, bm] = String(bedTime || '').split(':').map(Number)
  const [wh, wm] = String(wakeTime || '').split(':').map(Number)
  if ([bh, bm, wh, wm].some(n => !Number.isFinite(n))) return 0
  const bed = bh * 60 + bm
  const wake = wh * 60 + wm
  if (wake === bed) return 0
  return wake > bed ? wake - bed : 1440 - bed + wake
}

function formatMinutes(minutes) {
  const m = Number(minutes) || 0
  if (m <= 0) return '—'
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (!h) return `${rest}分钟`
  return rest ? `${h}小时${rest}分钟` : `${h}小时`
}

function qualityText(q) {
  const n = Number(q) || 0
  if (n >= 9) return '睡得非常好'
  if (n >= 7) return '还不错'
  if (n >= 5) return '一般'
  if (n >= 3) return '较差'
  return '很差'
}

function qualityClass(q) {
  const n = Number(q) || 0
  if (n >= 8) return 'good'
  if (n >= 6) return 'mid'
  return 'low'
}

function todayStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

function dayLabel(date) {
  const today = todayStr()
  if (date === today) return `今天 · ${date}`
  const yesterday = new Date(Date.now() + 8 * 3600 * 1000 - 86400000).toISOString().slice(0, 10)
  if (date === yesterday) return `昨天 · ${date}`
  return date
}

Page({
  data: {
    bedTime: '23:00',
    wakeTime: '07:00',
    durationMinutes: 480,
    durationText: '8小时',
    quality: 7,
    qualityText: qualityText(7),
    qualityClass: qualityClass(7),
    qualityScores: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    note: '',
    today: todayStr(),
    logDate: todayStr(),
    logDateText: dayLabel(todayStr()),
    filterDate: '',
    summary: { count: 0, avgDuration: 0, avgQuality: 0 },
    avgDurationText: '—',
    records: [],
    filteredRecords: [],
    loading: false,
    saving: false
  },

  onShow() {
    if (!isLoggedIn()) {
      wx.switchTab({ url: '/pages/index/index' })
      return
    }
    this.loadData()
  },

  onLogDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    if (value > todayStr()) return wx.showToast({ title: '不能记未来的睡眠', icon: 'none' })
    const existing = this.data.records.find(item => item.date === value)
    this.setData({ logDate: value, logDateText: dayLabel(value) })
    if (existing) {
      this.fillFromRecord(existing)
      wx.showToast({ title: '已载入当晚记录，可修改后保存', icon: 'none' })
    } else {
      const bedTime = '23:00'
      const wakeTime = '07:00'
      const quality = 7
      this.setData({ quality, qualityText: qualityText(quality), qualityClass: qualityClass(quality), note: '' })
      this.recalc(bedTime, wakeTime)
    }
  },

  fillFromRecord(record) {
    if (!record) return
    const bedTime = record.bedTime || '23:00'
    const wakeTime = record.wakeTime || '07:00'
    const quality = Number(record.quality) || 7
    this.setData({
      bedTime,
      wakeTime,
      quality,
      qualityText: qualityText(quality),
      qualityClass: qualityClass(quality),
      note: record.note || ''
    })
    this.recalc(bedTime, wakeTime)
  },

  onRecordTap(e) {
    const { id } = e.currentTarget.dataset
    const record = this.data.records.find(item => item._id === id)
    if (!record) return
    this.setData({ logDate: record.date, logDateText: dayLabel(record.date) })
    this.fillFromRecord(record)
    wx.pageScrollTo({ scrollTop: 0, duration: 200 })
  },

  onFilterDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    this.setData({ filterDate: value })
    this.applyFilter(this.data.records, value)
  },

  clearFilterDate() {
    this.setData({ filterDate: '' })
    this.applyFilter(this.data.records, '')
  },

  applyFilter(records, filterDate) {
    const list = records || []
    this.setData({
      filteredRecords: filterDate ? list.filter(item => item.date === filterDate) : list
    })
  },

  recalc(bedTime, wakeTime) {
    const durationMinutes = calcMinutes(bedTime, wakeTime)
    this.setData({
      bedTime,
      wakeTime,
      durationMinutes,
      durationText: formatMinutes(durationMinutes)
    })
  },

  onBedTimeChange(e) {
    this.recalc(e.detail.value, this.data.wakeTime)
  },

  onWakeTimeChange(e) {
    this.recalc(this.data.bedTime, e.detail.value)
  },

  onQualityTap(e) {
    const quality = Number(e.currentTarget.dataset.score)
    this.setData({ quality, qualityText: qualityText(quality), qualityClass: qualityClass(quality) })
  },

  onNoteInput(e) {
    this.setData({ note: e.detail.value })
  },

  async loadData() {
    try {
      this.setData({ loading: true })
      const [records, summary] = await Promise.all([
        api.sleep({ action: 'list', limit: 365 }),
        api.sleep({ action: 'summary' })
      ])
      const list = (records || []).map(item => ({
        ...item,
        durationText: formatMinutes(item.durationMinutes),
        qualityText: qualityText(item.quality),
        qualityClass: qualityClass(item.quality)
      }))
      const filterDate = this.data.filterDate
      this.setData({
        records: list,
        filteredRecords: filterDate ? list.filter(item => item.date === filterDate) : list,
        summary: summary || { count: 0, avgDuration: 0, avgQuality: 0 },
        avgDurationText: formatMinutes(summary && summary.avgDuration),
        loading: false
      })
    } catch (err) {
      console.error('loadSleep:', err)
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  async submit() {
    if (this.data.saving) return
    const { bedTime, wakeTime, durationMinutes, quality, note } = this.data
    if (durationMinutes <= 0) {
      return wx.showToast({ title: '入睡和醒来时间不能相同', icon: 'none' })
    }
    if (durationMinutes > 16 * 60) {
      return wx.showModal({
        title: '时间好像填反了',
        content: `当前算出来睡了 ${formatMinutes(durationMinutes)}，确定要保存吗？`,
        success: (res) => { if (res.confirm) this.doSave(bedTime, wakeTime, durationMinutes, quality, note) }
      })
    }
    this.doSave(bedTime, wakeTime, durationMinutes, quality, note)
  },

  async doSave(bedTime, wakeTime, durationMinutes, quality, note) {
    try {
      this.setData({ saving: true })
      const result = await api.sleep({ action: 'create', bedTime, wakeTime, quality, note, date: this.data.logDate })
      wx.showToast({ title: result && result.updated ? '已更新当晚睡眠' : '已记录睡眠', icon: 'success' })
      const today = todayStr()
      this.setData({ note: '', logDate: today, logDateText: dayLabel(today) })
      await this.loadData()
    } catch (err) {
      console.error('saveSleep:', err)
      wx.showModal({ title: '保存失败', content: err.message || '请稍后重试', showCancel: false })
    } finally {
      this.setData({ saving: false })
    }
  },

  onDeleteRecord(e) {
    const { id } = e.currentTarget.dataset
    wx.showModal({
      title: '删除睡眠记录',
      content: '确定删除这条睡眠记录吗？',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await api.sleep({ action: 'delete', id })
          wx.showToast({ title: '已删除', icon: 'success' })
          await this.loadData()
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' })
        }
      }
    })
  }
})
