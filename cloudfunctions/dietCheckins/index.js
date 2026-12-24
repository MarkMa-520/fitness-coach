const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const MEALS = ['早餐', '午餐', '晚餐', '加餐']

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { success: false, message: '登录状态失效，请重新登录' }

  try {
    const userRes = await db.collection('users').where({ openid: OPENID }).limit(1).get()
    const user = userRes.data[0]
    if (!user) return { success: false, message: '请先完成登录和身份选择' }

    if (event.action === 'create') {
      if (user.role !== 'member') return { success: false, message: '仅会员可提交饮食打卡' }
      const meal = String(event.meal || '')
      const content = String(event.content || '').trim().slice(0, 300)
      const date = /^\d{4}-\d{2}-\d{2}$/.test(event.date || '') ? event.date : today()
      const fileID = String(event.fileID || '')
      if (!MEALS.includes(meal)) return { success: false, message: '请选择餐次' }
      if (!content && !fileID) return { success: false, message: '请填写饮食内容或上传照片' }
      if (fileID && !fileID.startsWith('cloud://')) return { success: false, message: '图片尚未上传成功' }

      const record = {
        memberId: OPENID,
        memberName: user.nickName || '会员',
        meal,
        content,
        date,
        fileID,
        adherence: event.adherence === 'good' ? 'good' : 'normal',
        reviewNote: '',
        createdAt: db.serverDate()
      }
      const added = await db.collection('dietCheckins').add({ data: record })
      return { success: true, data: { _id: added._id, ...record } }
    }

    if (event.action === 'listMine') {
      const limit = Math.min(100, Math.max(1, Number(event.limit) || 30))
      const res = await db.collection('dietCheckins')
        .where({ memberId: OPENID }).orderBy('createdAt', 'desc').limit(limit).get()
      return { success: true, data: res.data }
    }

    if (event.action === 'summary') {
      const res = await db.collection('dietCheckins').where({ memberId: OPENID }).get()
      const dates = [...new Set(res.data.map(r => r.date).filter(Boolean))]
      return {
        success: true,
        data: {
          total: res.data.length,
          days: dates.length,
          today: res.data.filter(r => r.date === today()).length,
          week: res.data.filter(r => isThisWeek(r.date)).length
        }
      }
    }

    if (event.action === 'listCoach') {
      if (user.role !== 'coach') return { success: false, message: '仅教练可查看' }
      const limit = Math.min(100, Math.max(1, Number(event.limit) || 50))
      const res = await db.collection('dietCheckins').orderBy('createdAt', 'desc').limit(limit).get()
      return { success: true, data: res.data }
    }

    if (event.action === 'review') {
      if (user.role !== 'coach') return { success: false, message: '仅教练可点评' }
      const id = String(event.id || '')
      if (!id) return { success: false, message: '缺少记录编号' }
      const reviewNote = String(event.reviewNote || '').trim().slice(0, 300)
      await db.collection('dietCheckins').doc(id).update({
        data: { reviewNote, reviewedAt: db.serverDate() }
      })
      return { success: true, data: { _id: id, reviewNote } }
    }

    return { success: false, message: '未知操作' }
  } catch (err) {
    console.error('dietCheckins:', err)
    return { success: false, message: err.message || '饮食打卡服务暂时不可用' }
  }
}

function today() {
  const now = new Date(Date.now() + 8 * 3600 * 1000)
  return now.toISOString().slice(0, 10)
}

function isThisWeek(date) {
  const now = new Date(Date.now() + 8 * 3600 * 1000)
  const day = (now.getUTCDay() + 6) % 7
  const monday = new Date(now.getTime() - day * 86400000)
  const start = monday.toISOString().slice(0, 10)
  return date >= start && date <= today()
}
