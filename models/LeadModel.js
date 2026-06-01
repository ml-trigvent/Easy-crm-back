const { getPool } = require('../db');

class LeadModel {
    static async findByPhone(phone, uid) {
        const [rows] = await getPool().query('SELECT * FROM crm_leads WHERE phone = ? AND uid = ?', [phone, uid]);
        return rows;
    }

    static async create(uid, name, phone, source, stageId) {
        // Remove from deleted list if present
        await getPool().query('DELETE FROM crm_deleted_leads WHERE phone = ? AND uid = ?', [phone, uid]);
        const [result] = await getPool().query(
            'INSERT INTO crm_leads (uid, name, phone, source, stage_id) VALUES (?, ?, ?, ?, ?)',
            [uid, name, phone, source, stageId]
        );
        return result;
    }

    static async findAll(uid) {
        const [rows] = await getPool().query('SELECT * FROM crm_leads WHERE uid = ? ORDER BY created_at DESC', [uid]);
        return rows;
    }

    static async findById(id, uid) {
        const [rows] = await getPool().query('SELECT * FROM crm_leads WHERE id = ? AND uid = ?', [id, uid]);
        return rows[0];
    }

    static async deleteById(id, uid) {
        // Fetch the phone first before deleting
        const [leads] = await getPool().query('SELECT phone FROM crm_leads WHERE id = ? AND uid = ?', [id, uid]);
        if (leads.length > 0) {
            const phone = leads[0].phone;
            // Insert into crm_deleted_leads
            await getPool().query('INSERT IGNORE INTO crm_deleted_leads (phone, uid) VALUES (?, ?)', [phone, uid]);
        }
        const [result] = await getPool().query('DELETE FROM crm_leads WHERE id = ? AND uid = ?', [id, uid]);
        return result;
    }

    static async updateStage(id, stageId, uid) {
        const [result] = await getPool().query('UPDATE crm_leads SET stage_id = ? WHERE id = ? AND uid = ?', [stageId, id, uid]);
        return result;
    }

    static async updateNotes(id, notes, uid) {
        const [result] = await getPool().query('UPDATE crm_leads SET notes = ? WHERE id = ? AND uid = ?', [notes, id, uid]);
        return result;
    }

    static async getPipelineDeals(uid) {
        const [rows] = await getPool().query(`
            SELECT 
                d.id as deal_id, 
                d.value, 
                l.id as lead_id, 
                l.name as lead_name, 
                l.phone, 
                l.source, 
                l.stage_id,
                DATE_FORMAT(l.created_at, '%h:%i %p, %b %d') as time_formatted
            FROM crm_deals d
            JOIN crm_leads l ON d.lead_id = l.id
            WHERE l.uid = ?
        `, [uid]);
        return rows;
    }

    static async getLeadsWithLatestMessage(uid) {
        const [rows] = await getPool().query(`
            SELECT 
                l.id, 
                l.name, 
                l.phone, 
                l.source, 
                l.stage_id,
                m.message as latest_message,
                m.type as latest_message_type,
                m.created_at as latest_message_time
            FROM crm_leads l
            LEFT JOIN crm_messages m ON m.id = (
                SELECT id 
                FROM crm_messages 
                WHERE lead_id = l.id 
                ORDER BY created_at DESC, id DESC 
                LIMIT 1
            )
            WHERE l.uid = ?
            ORDER BY COALESCE(m.created_at, l.created_at) DESC
        `, [uid]);
        return rows;
    }

    static async getLeadsWithLatestMessageForAgent(uid, agentUid, agentName) {
        const [rows] = await getPool().query(`
            SELECT DISTINCT 
                l.id, 
                l.name, 
                l.phone, 
                l.source, 
                l.stage_id,
                m.message as latest_message,
                m.type as latest_message_type,
                m.created_at as latest_message_time
            FROM crm_leads l
            JOIN crm_tickets t ON l.id = t.lead_id
            LEFT JOIN crm_messages m ON m.id = (
                SELECT id 
                FROM crm_messages 
                WHERE lead_id = l.id 
                ORDER BY created_at DESC, id DESC 
                LIMIT 1
            )
            WHERE l.uid = ? AND t.assigned_agent_id = ?
            ORDER BY COALESCE(m.created_at, l.created_at) DESC
        `, [uid, agentUid]);
        return rows;
    }
}

module.exports = LeadModel;
