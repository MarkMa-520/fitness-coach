// cloudfunctions/getMembers/index.js
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext()
  const openid = wxContext.OPENID

  try {
    const { keyword, status, limit = 50, page = 1 } = event

    // 查询当前用户是否为教练
    const userCollection = db.collection('users')
    const { data: coachInfo } = await userCollection
      .where({ _openid: openid })
      .get()

    if (!coachInfo.length || coachInfo[0].role !== 'coach') {
      return {
        code: -1,
        message: '无权限：仅教练可查看学员列表',
        data: null
      }
    }

    // 构建查询条件：学员的 coachId 或 createdOpenid 为当前教练
    let query = {
      role: 'member',
      coachOpenid: openid
    }

    if (status) {
      query.status = status
    }

    if (keyword) {
      query = _.and([
        { role: 'member', coachOpenid: openid },
        _.or([
          { nickName: db.RegExp({ regexp: keyword, options: 'i' }) },
          { name: db.RegExp({ regexp: keyword, options: 'i' }) }
        ])
      ])
    }

    const skip = (page - 1) * limit
    const { data: members } = await userCollection
      .where(query)
      .orderBy('joinDate', 'desc')
      .skip(skip)
      .limit(limit)
      .get()

    // 查询每个学员的计划数量
    const planCollection = db.collection('plans')
    const membersWithStats = await Promise.all(
      members.map(async (member) => {
        const { total: planCount } = await planCollection
          .where({ memberId: member._openid || member._id, _openid: openid })
          .count()

        const { total: logCount } = await db.collection('workout_logs')
          .where({ memberId: member._openid || member._id, coachOpenid: openid })
          .count()

        return {
          ...member,
          planCount,
          logCount,
          name: member.name || member.nickName || '未知学员',
          status: member.status || 'active',
          goal: member.goal || '',
          joinDate: member.joinDate || member.createdAt,
          lastActiveAt: member.lastLoginAt || member.updatedAt
        }
      })
    )

    return {
      code: 0,
      message: 'success',
      data: membersWithStats
    }
  } catch (err) {
    console.error('getMembers error:', err)
    return {
      code: -1,
      message: err.message || '获取学员列表失败',
      data: null
    }
  }
}
