const { getPool } = require('../db');

class DealModel {
    static async create(uid, leadId, value) {
        const [result] = await getPool().query(
            'INSERT INTO crm_deals (uid, lead_id, value) VALUES (?, ?, ?)',
            [uid, leadId, value]
        );
        return result;
    }

    static async findByLeadId(leadId) {
        const [rows] = await getPool().query('SELECT * FROM crm_deals WHERE lead_id = ?', [leadId]);
        return rows[0]; // Normally 1 deal per lead in our simple relation
    }
}

module.exports = DealModel;
