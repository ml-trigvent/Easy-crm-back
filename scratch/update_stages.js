const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../../backend/easyclient/.env') });

async function runStageMigration() {
  const connection = await mysql.createConnection({
    host: process.env.DBHOST || '127.0.0.1',
    port: process.env.DBPORT || 3306,
    user: process.env.DBUSER || 'root',
    password: process.env.DBPASS || '',
    database: 'easy_crm'
  });

  console.log("Applying pipeline stages update to active easy_crm instance...");

  // 1. Move existing leads in demo/negotiation to 'contacted' to avoid losing them
  try {
    const [result] = await connection.query(`
      UPDATE crm_leads 
      SET stage_id = 'contacted' 
      WHERE stage_id IN ('demo', 'negotiation')
    `);
    console.log(`Reassigned ${result.affectedRows} leads from retired stages to 'Contacted'`);
  } catch (err) {
    console.error("Error reassigning leads:", err);
  }

  // 2. Delete the retired stages
  try {
    await connection.query(`
      DELETE FROM crm_stages 
      WHERE id IN ('demo', 'negotiation')
    `);
    console.log("Retired stages 'demo' and 'negotiation' deleted from crm_stages");
  } catch (err) {
    console.error("Error deleting retired stages:", err);
  }

  const defaultStages = [
    { id: 'new', name: 'New Inquiry', color: '#3b82f6', position: 1 },
    { id: 'contacted', name: 'Contacted', color: '#f59e0b', position: 2 },
    { id: 'payment', name: 'Payment Done', color: '#06b6d4', position: 3 },
    { id: 'won', name: 'Closed Deal', color: '#10b981', position: 4 }
  ];

  for (const stage of defaultStages) {
    try {
      await connection.query(`
        INSERT INTO crm_stages (id, name, color, position)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE name = VALUES(name), color = VALUES(color), position = VALUES(position)
      `, [stage.id, stage.name, stage.color, stage.position]);
      console.log(`Successfully upserted stage: ${stage.id} ("${stage.name}")`);
    } catch (err) {
      console.error(`Error upserting stage ${stage.id}:`, err);
    }
  }

  await connection.end();
  console.log("Stage migration complete!");
}

runStageMigration().catch(console.error);
