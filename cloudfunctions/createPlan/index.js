// cloudfunctions/createPlan/index.js - 创建/更新训练计划
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();

  try {
    const action = event.action || 'create';

    // ============================================
    // action === 'create'：创建新计划
    // ============================================
    if (action === 'create') {
      const {
        memberId,
        name,
        title,
        goal,
        difficulty,
        duration,
        description,
        exercises,
        days,
        status,
        assessmentId
      } = event;

      // 判断当前用户角色
      const userResult = await db.collection('users').where({ openid: OPENID }).get();
      const user = userResult.data[0];
      const isCoach = user && user.role === 'coach';

      // 目标会员：教练传入 memberId 则给会员创建，否则给自己创建
      let targetMemberId = memberId || OPENID;

      // 教练给会员创建时，校验会员存在
      if (isCoach && memberId && memberId !== OPENID) {
        const memberResult = await db.collection('users').where({
          openid: memberId,
          role: 'member'
        }).get();
        if (memberResult.data.length === 0) {
          return { success: false, message: '会员不存在' };
        }
      }

      // 将该会员之前的活跃计划标记为归档
      await db.collection('plans').where({
        memberId: targetMemberId,
        status: 'active'
      }).update({
        data: { status: 'archived' }
      });

      // 统一处理 days 数据
      let planDays = [];
      if (days && Array.isArray(days) && days.length > 0) {
        planDays = days.map(day => ({
          day: day.day || 1,
          title: day.title || `第${day.day || 1}天`,
          exercises: (day.exercises || []).map((ex, idx) => formatExercise(ex, idx)),
          completed: false
        }));
      } else if (exercises && Array.isArray(exercises)) {
        // 前端直接传 exercises，包装为一天的计划
        planDays = [{
          day: 1,
          title: '第1天',
          exercises: exercises.map((ex, idx) => formatExercise(ex, idx)),
          completed: false
        }];
      }

      const planTitle = title || name || '训练计划';

      const newPlan = {
        memberId: targetMemberId,
        coachId: isCoach ? OPENID : '',
        title: planTitle,
        name: planTitle,
        goal: goal || 'strength',
        difficulty: difficulty || 2,
        duration: duration || 45,
        description: description || '',
        days: planDays,
        status: status || 'active',
        assessmentId: assessmentId || '',
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      };

      const result = await db.collection('plans').add({ data: newPlan });

      return {
        success: true,
        planId: result._id,
        message: '计划创建成功'
      };
    }

    // ============================================
    // action === 'update'：更新已有计划
    // ============================================
    if (action === 'update' && event.planId) {
      const { planId } = event;

      const planResult = await db.collection('plans').doc(planId).get();
      if (!planResult.data) {
        return { success: false, message: '计划不存在' };
      }
      const plan = planResult.data;

      // 只有创建者能修改
      if (plan.coachId && plan.coachId !== OPENID) {
        return { success: false, message: '无权限：只能修改自己创建的计划' };
      }
      if (!plan.coachId && plan.memberId !== OPENID) {
        return { success: false, message: '无权限' };
      }

      const updateData = { updatedAt: db.serverDate() };
      if (event.name || event.title) updateData.title = event.name || event.title;
      if (event.name || event.title) updateData.name = event.name || event.title;
      if (event.goal) updateData.goal = event.goal;
      if (event.difficulty !== undefined) updateData.difficulty = event.difficulty;
      if (event.duration !== undefined) updateData.duration = event.duration;
      if (event.description !== undefined) updateData.description = event.description;
      if (event.assessmentId !== undefined) updateData.assessmentId = event.assessmentId;

      if (event.days || event.exercises) {
        const exercises = event.exercises || (event.days && event.days[0] ? event.days[0].exercises : []);
        updateData.days = [{
          day: 1,
          title: '第1天',
          exercises: exercises.map((ex, idx) => formatExercise(ex, idx)),
          completed: false
        }];
      }

      await db.collection('plans').doc(planId).update({ data: updateData });

      return {
        success: true,
        message: '计划更新成功'
      };
    }

    // ============================================
    // action === 'delete'：删除计划
    // ============================================
    if (action === 'delete' && event.planId) {
      const { planId } = event;

      const planResult = await db.collection('plans').doc(planId).get();
      if (!planResult.data) {
        return { success: false, message: '计划不存在' };
      }
      const plan = planResult.data;
      if (plan.coachId && plan.coachId !== OPENID) {
        return { success: false, message: '无权限' };
      }
      if (!plan.coachId && plan.memberId !== OPENID) {
        return { success: false, message: '无权限' };
      }

      await db.collection('plans').doc(planId).remove();

      return { success: true, message: '计划已删除' };
    }

    return { success: false, message: '未知的 action' };
  } catch (err) {
    console.error('createPlan 错误:', err);
    return { success: false, message: err.message };
  }
};

// 统一格式化动作数据
function formatExercise(ex, idx) {
  return {
    exerciseId: ex.exerciseId || ex._id || ex.id || `temp_${Date.now()}_${idx}`,
    name: ex.name || '',
    category: ex.category || ex.muscle || '',
    level: ex.level || '',
    coverUrl: ex.coverUrl || ex.image || '',
    videoUrl: ex.videoUrl || '',
    sets: ex.sets || 3,
    reps: ex.reps ? String(ex.reps) : '10-12',
    rest: ex.rest || 60,
    notes: ex.notes || '',
    completed: ex.completed || false
  };
}
