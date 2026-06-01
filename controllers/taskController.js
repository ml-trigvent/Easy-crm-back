const { getPool } = require('../db');
const yup = require('yup');

// Validation schema for creating a task
const taskSchema = yup.object().shape({
  title: yup.string().required('Task title is required').min(3, 'Title must be at least 3 characters'),
  leadId: yup.number().required('Lead selection is required').positive().integer(),
  priority: yup.string().required('Priority is required').oneOf(['Low', 'Medium', 'High']),
  dueDate: yup.date().required('Due date is required')
});

exports.getTasks = async (req, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query(`
      SELECT t.id, t.title, t.priority, DATE_FORMAT(t.due_date, '%Y-%m-%d') as dueDate, t.completed, t.lead_id as leadId
      FROM crm_tasks t
      ORDER BY t.due_date ASC
    `);

    // The frontend currently uses leadId string and boolean completed
    const formattedRows = rows.map(row => ({
      ...row,
      completed: !!row.completed
    }));

    res.json({ success: true, data: formattedRows });
  } catch (error) {
    console.error("Error fetching tasks:", error);
    res.status(500).json({ success: false, error: "Failed to fetch tasks" });
  }
};

exports.createTask = async (req, res) => {
  try {
    // Validate request body
    const validatedData = await taskSchema.validate(req.body, { abortEarly: false });
    
    const pool = getPool();

    // Agent Protection
    if (req.user.role === 'agent') {
      const [ticketRows] = await pool.query(
        'SELECT 1 FROM crm_tickets WHERE lead_id = ? AND assigned_agent_id = ? LIMIT 1',
        [validatedData.leadId, req.user.agent_uid]
      );
      if (ticketRows.length === 0) {
        return res.status(403).json({ success: false, error: "Access denied. You cannot create tasks for leads you do not have an assigned ticket for." });
      }
    }
    
    const [result] = await pool.query(
      `INSERT INTO crm_tasks (lead_id, title, priority, due_date) VALUES (?, ?, ?, ?)`,
      [validatedData.leadId, validatedData.title, validatedData.priority, validatedData.dueDate]
    );

    const newTask = {
      id: result.insertId,
      leadId: validatedData.leadId,
      title: validatedData.title,
      priority: validatedData.priority,
      dueDate: new Date(validatedData.dueDate).toISOString().split('T')[0],
      completed: false
    };

    res.status(201).json({ success: true, data: newTask });
  } catch (error) {
    if (error instanceof yup.ValidationError) {
      return res.status(400).json({ success: false, errors: error.errors });
    }
    console.error("Error creating task:", error);
    res.status(500).json({ success: false, error: "Failed to create task" });
  }
};

exports.completeTask = async (req, res) => {
  try {
    const taskId = req.params.id;
    const pool = getPool();

    // Agent Protection
    if (req.user.role === 'agent') {
      const [taskRows] = await pool.query('SELECT lead_id FROM crm_tasks WHERE id = ?', [taskId]);
      if (taskRows.length === 0) {
        return res.status(404).json({ success: false, error: "Task not found" });
      }
      const leadId = taskRows[0].lead_id;
      const [ticketRows] = await pool.query(
        'SELECT 1 FROM crm_tickets WHERE lead_id = ? AND assigned_agent_id = ? LIMIT 1',
        [leadId, req.user.agent_uid]
      );
      if (ticketRows.length === 0) {
        return res.status(403).json({ success: false, error: "Access denied. You can only complete tasks associated with leads assigned to you." });
      }
    }
    
    const [result] = await pool.query(
      `UPDATE crm_tasks SET completed = TRUE WHERE id = ?`,
      [taskId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: "Task not found" });
    }

    res.json({ success: true, message: "Task completed successfully" });
  } catch (error) {
    console.error("Error completing task:", error);
    res.status(500).json({ success: false, error: "Failed to complete task" });
  }
};

exports.deleteTask = async (req, res) => {
  try {
    const taskId = req.params.id;
    const pool = getPool();

    // Agent Protection
    if (req.user.role === 'agent') {
      const [taskRows] = await pool.query('SELECT lead_id FROM crm_tasks WHERE id = ?', [taskId]);
      if (taskRows.length === 0) {
        return res.status(404).json({ success: false, error: "Task not found" });
      }
      const leadId = taskRows[0].lead_id;
      const [ticketRows] = await pool.query(
        'SELECT 1 FROM crm_tickets WHERE lead_id = ? AND assigned_agent_id = ? LIMIT 1',
        [leadId, req.user.agent_uid]
      );
      if (ticketRows.length === 0) {
        return res.status(403).json({ success: false, error: "Access denied. You can only delete tasks associated with leads assigned to you." });
      }
    }
    
    const [result] = await pool.query(
      `DELETE FROM crm_tasks WHERE id = ?`,
      [taskId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: "Task not found" });
    }

    res.json({ success: true, message: "Task deleted successfully" });
  } catch (error) {
    console.error("Error deleting task:", error);
    res.status(500).json({ success: false, error: "Failed to delete task" });
  }
};
