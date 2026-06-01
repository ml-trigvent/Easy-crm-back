const { getPool } = require('../db');

class MessageModel {
    static async create(leadId, message, type = 'incoming') {
        const pool = getPool();
        const [result] = await pool.query(
            `INSERT INTO crm_messages (lead_id, message, type) VALUES (?, ?, ?)`,
            [leadId, message, type]
        );
        return result;
    }

    static async getByLeadId(leadId) {
        const pool = getPool();
        const [rows] = await pool.query(
            `SELECT id, lead_id, message, type, created_at FROM crm_messages WHERE lead_id = ? ORDER BY created_at ASC`,
            [leadId]
        );
        return rows;
    }
}

module.exports = MessageModel;
