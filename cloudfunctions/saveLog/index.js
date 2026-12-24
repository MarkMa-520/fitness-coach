// cloudfunctions/saveLog/index.js - 保存训练记录
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();

  try {
    if (event.action === 'dashboard' || event.action === 'stats') {
      const logs = (await db.collection('logs').where({ memberId: OPENID }).get()).data;
      const days = [...new Set(logs.map(log => log.date).filter(Boolean))].sort();
      const totalDuration = logs.reduce((sum, log) => sum + Number(log.duration || 0), 0);
      const today = beijingDate(new Date());
      const streakDays = calculateStreak(days, today);
      const week = lastSevenDays(today).map(date => {
        const dayLogs = logs.filter(log => log.date === date);
        return {
          date,
          count: dayLogs.length,
          duration: dayLogs.reduce((sum, log) => sum + Number(log.duration || 0), 0),
          completed: dayLogs.length > 0
        };
      });
      return {
        success: true,
        data: {
          totalWorkouts: days.length,
          totalLogs: logs.length,
          totalDuration,
          totalCalories: logs.reduce((sum, log) => sum + Number(log.calories || 0), 0),
          streakDays,
          todayCount: logs.filter(log => log.date === today).length,
          weekCount: week.filter(day => day.completed).length,
          week
        }
      };
    }

    // ============================================
    // action === 'list'：获取训练记录列表
    // ============================================
    if (event.action === 'list') {
      const { limit = 10 } = event;
      const result = await db.collection('logs')
        .where({ memberId: OPENID })
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();

      return {
        success: true,
        data: result.data
      };
    }

    // ============================================
    // action === 'startWorkout'：开始训练
    // ============================================
    if (event.action === 'startWorkout') {
      return { success: true };
    }

    // ============================================
    // action === 'toggleExercise'：切换动作完成状态
    // ============================================
    if (event.action === 'toggleExercise') {
      const { planId, exerciseId, completed } = event;

      // 获取当前计划
      const planResult = await db.collection('plans').doc(planId).get();
      const plan = planResult.data;

      // 找到对应动作并更新完成状态
      let updatedDays = plan.days.map(day => {
        if (day.exercises) {
          day.exercises = day.exercises.map(ex => {
            if (ex.exerciseId === exerciseId) {
              return { ...ex, completed };
            }
            return ex;
          });
          
          // 检查当天是否全部完成
          const allDone = day.exercises.every(ex => ex.completed);
          day.completed = allDone;
        }
        return day;
      });

      // 更新计划
      await db.collection('plans').doc(planId).update({
        data: { days: updatedDays }
      });

      // 同时记录一条训练日志
      if (completed) {
        await db.collection('logs').add({
          data: {
            memberId: OPENID,
            planId,
            exerciseId,
            date: new Date().toISOString().split('T')[0],
            completedAt: db.serverDate()
          }
        });
      }

      return { success: true };
    }

    // ============================================
    // action === 'saveWorkout'：保存完整训练记录
    // ============================================
    if (event.action === 'saveWorkout') {
      const { planId, duration, completedExercises, feedback, rating } = event;
      const minutes = Math.round(Number(duration) || 0);
      if (minutes < 1 || minutes > 600) return { success: false, message: '训练时长需在1到600分钟之间' };

      const log = {
        memberId: OPENID,
        planId: planId || '',
        workoutName: String(event.workoutName || '自主训练').trim().slice(0, 40),
        date: beijingDate(new Date()),
        duration: minutes,
        completedExercises: completedExercises || [],
        feedback: feedback || '',
        rating: rating || 0,
        createdAt: db.serverDate()
      };

      const result = await db.collection('logs').add({ data: log });

      return {
        success: true,
        logId: result._id
      };
    }

    return { success: false, message: '未知的 action' };
  } catch (err) {
    console.error('saveLog 错误:', err);
    return { success: false, message: err.message };
  }
};

function beijingDate(date) {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function lastSevenDays(today) {
  const end = new Date(today + 'T00:00:00Z');
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(end.getTime() - (6 - index) * 86400000);
    return date.toISOString().slice(0, 10);
  });
}

function calculateStreak(dates, today) {
  const set = new Set(dates);
  const cursor = new Date(today + 'T00:00:00Z');
  if (!set.has(today)) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let count = 0;
  while (set.has(cursor.toISOString().slice(0, 10))) {
    count += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return count;
}
