const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { success: false, message: '登录状态失效，请重新登录' }

  try {
    const userRes = await db.collection('users').where({ openid: OPENID }).limit(1).get()
    const user = userRes.data[0]
    if (!user) return { success: false, message: '请先完成登录和身份选择' }

    if (event.action === 'create') {
      const fileID = String(event.fileID || '')
      if (!fileID.startsWith('cloud://')) return { success: false, message: '图片尚未上传成功，请重试' }
      const memberName = String(event.memberName || '').trim().slice(0, 30)
      const note = String(event.note || '').trim().slice(0, 300)
      const testDate = /^\d{4}-\d{2}-\d{2}$/.test(event.testDate || '')
        ? event.testDate
        : new Date().toISOString().slice(0, 10)
      if (!memberName) return { success: false, message: '请填写体测日期对应的会员姓名' }

      const tempRes = await cloud.getTempFileURL({ fileList: [fileID] }).catch(() => null)
      if (!tempRes || !tempRes.fileList || !tempRes.fileList[0].tempFileURL) {
        return { success: false, message: '图片不存在或已失效，请重新上传' }
      }

      const record = {
        openid: OPENID,
        uploaderRole: user.role,
        uploaderName: user.nickName || '会员',
        memberRecordId: String(event.memberRecordId || '').slice(0, 100),
        memberName,
        testDate,
        note,
        fileID,
        size: Number(event.size) || 0,
        status: 'pending_review',
        reviewNote: '',
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
      const added = await db.collection('assessmentUploads').add({ data: record })
      return { success: true, data: { _id: added._id, ...record } }
    }

    if (event.action === 'listMine') {
      const res = await db.collection('assessmentUploads')
        .where({ openid: OPENID }).orderBy('createdAt', 'desc').limit(100).get()
      return { success: true, data: res.data }
    }

    if (event.action === 'listCoach') {
      if (user.role !== 'coach') return { success: false, message: '仅教练可查看体测上传' }
      const page = Math.max(1, Math.min(100, Number(event.page) || 1))
      const pageSize = Math.min(50, Math.max(1, Number(event.pageSize) || 20))
      const res = await db.collection('assessmentUploads')
        .orderBy('createdAt', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
      return { success: true, data: res.data }
    }

    if (event.action === 'review') {
      if (user.role !== 'coach') return { success: false, message: '仅教练可处理体测上传' }
      const id = String(event.id || '')
      if (!id) return { success: false, message: '缺少记录编号' }
      const status = event.status === 'reviewed' ? 'reviewed' : 'pending_review'
      const reviewNote = String(event.reviewNote || '').trim().slice(0, 300)
      await db.collection('assessmentUploads').doc(id).update({
        data: { status, reviewNote, updatedAt: db.serverDate() }
      })
      return { success: true, data: { _id: id, status, reviewNote } }
    }

    return { success: false, message: '未知操作' }
  } catch (err) {
    console.error('assessmentUploads:', err)
    return { success: false, message: err.message || '体测上传服务暂时不可用' }
  }
}
