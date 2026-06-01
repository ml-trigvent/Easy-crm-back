const { getPool } = require('../db');

class StageModel {
    static async findAll() {
        const [rows] = await getPool().query('SELECT * FROM crm_stages ORDER BY position ASC');
        return rows;
    }

    static async create(id, name, color, position) {
        const [result] = await getPool().query(
            'INSERT INTO crm_stages (id, name, color, position) VALUES (?, ?, ?, ?)',
            [id, name, color, position]
        );
        return result;
    }

    static async update(id, name, color, position) {
        const [result] = await getPool().query(
            'UPDATE crm_stages SET name = ?, color = ?, position = ? WHERE id = ?',
            [name, color, position, id]
        );
        return result;
    }

    static async delete(id) {
        const [result] = await getPool().query('DELETE FROM crm_stages WHERE id = ?', [id]);
        return result;
    }
}

module.exports = StageModel;
