const { getPool } = require('../db');

class TicketModel {
    static async create(uid, leadId, subject, description, priority = 'Medium', status = 'Open', assignedAgentId = null, assignedAgentName = null) {
        const pool = getPool();
        const [result] = await pool.query(
            `INSERT INTO crm_tickets (uid, lead_id, subject, description, priority, status, assigned_agent_id, assigned_agent_name) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [uid, leadId, subject, description, priority, status, assignedAgentId, assignedAgentName]
        );
        const ticketId = result.insertId;

        // Add initial history timeline entry
        let welcomeMsg = `Ticket created with priority: ${priority}.`;
        if (assignedAgentName) {
            welcomeMsg += ` Assigned to agent: ${assignedAgentName}.`;
        }
        await this.addHistory(ticketId, 'Ticket Created', assignedAgentName, welcomeMsg);

        return ticketId;
    }

    static async findAll(uid, role = 'admin', agentUid = null, agentName = null) {
        const pool = getPool();
        let queryStr = `
            SELECT t.*, l.name as lead_name, l.phone as lead_phone 
            FROM crm_tickets t 
            LEFT JOIN crm_leads l ON t.lead_id = l.id 
            WHERE t.uid = ?
        `;
        const params = [uid];

        if (role === 'agent') {
            queryStr += ` AND t.assigned_agent_id = ?`;
            params.push(agentUid);
        }

        queryStr += ` ORDER BY t.created_at DESC`;

        const [rows] = await pool.query(queryStr, params);
        return rows;
    }

    static async findById(id, uid) {
        const pool = getPool();
        const [rows] = await pool.query(
            `SELECT t.*, l.name as lead_name, l.phone as lead_phone 
             FROM crm_tickets t 
             LEFT JOIN crm_leads l ON t.lead_id = l.id 
             WHERE t.id = ? AND t.uid = ?`,
            [id, uid]
        );
        return rows[0];
    }

    static async update(id, uid, data, updaterName = 'System') {
        const pool = getPool();
        const existing = await this.findById(id, uid);
        if (!existing) {
            throw new Error('Ticket not found');
        }

        const updates = [];
        const params = [];
        const historyEntries = [];

        // Compare status
        if (data.status !== undefined && data.status !== existing.status) {
            updates.push('status = ?');
            params.push(data.status);
            historyEntries.push({
                action: `Status changed to ${data.status}`,
                comment: `Status shifted from '${existing.status}' to '${data.status}' by ${updaterName}.`
            });
        }

        // Compare priority
        if (data.priority !== undefined && data.priority !== existing.priority) {
            updates.push('priority = ?');
            params.push(data.priority);
            historyEntries.push({
                action: `Priority updated to ${data.priority}`,
                comment: `Priority changed from '${existing.priority}' to '${data.priority}' by ${updaterName}.`
            });
        }

        // Compare assigned agent
        if (data.assigned_agent_id !== undefined && data.assigned_agent_id !== existing.assigned_agent_id) {
            updates.push('assigned_agent_id = ?', 'assigned_agent_name = ?');
            params.push(data.assigned_agent_id, data.assigned_agent_name || null);
            
            const oldAgent = existing.assigned_agent_name || 'Unassigned';
            const newAgent = data.assigned_agent_name || 'Unassigned';
            historyEntries.push({
                action: data.assigned_agent_name ? `Agent assigned` : `Agent unassigned`,
                comment: `Assignee reassigned from '${oldAgent}' to '${newAgent}' by ${updaterName}.`
            });
        }

        // Compare subject
        if (data.subject !== undefined && data.subject !== existing.subject) {
            updates.push('subject = ?');
            params.push(data.subject);
        }

        // Compare description
        if (data.description !== undefined && data.description !== existing.description) {
            updates.push('description = ?');
            params.push(data.description);
        }

        if (updates.length === 0) {
            return existing; // No changes
        }

        params.push(id, uid);
        await pool.query(
            `UPDATE crm_tickets SET ${updates.join(', ')} WHERE id = ? AND uid = ?`,
            params
        );

        // Write audit history logs
        for (const entry of historyEntries) {
            await this.addHistory(id, entry.action, updaterName, entry.comment);
        }

        return this.findById(id, uid);
    }

    static async addHistory(ticketId, action, agentName = 'System', comment = null) {
        const pool = getPool();
        const [result] = await pool.query(
            `INSERT INTO crm_ticket_history (ticket_id, action, agent_name, comment) 
             VALUES (?, ?, ?, ?)`,
            [ticketId, action, agentName, comment]
        );
        return result.insertId;
    }

    static async getHistory(ticketId) {
        const pool = getPool();
        const [rows] = await pool.query(
            `SELECT * FROM crm_ticket_history 
             WHERE ticket_id = ? 
             ORDER BY created_at ASC`,
            [ticketId]
        );
        return rows;
    }
}

module.exports = TicketModel;
