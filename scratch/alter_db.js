const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../../backend/easyclient/.env') });

async function runMigration() {
  const connection = await mysql.createConnection({
    host: process.env.DBHOST || '127.0.0.1',
    port: process.env.DBPORT || 3306,
    user: process.env.DBUSER || 'root',
    password: process.env.DBPASS || '',
    database: 'easy_crm'
  });

  console.log("Applying column alterations to active easy_crm instance...");

  const queries = [
    'ALTER TABLE crm_leads ADD COLUMN assigned_to VARCHAR(255) DEFAULT NULL',
    'ALTER TABLE crm_leads ADD COLUMN assigned_name VARCHAR(255) DEFAULT NULL',
    'ALTER TABLE crm_leads ADD COLUMN response_time_seconds INT DEFAULT NULL',
    'ALTER TABLE crm_leads ADD COLUMN last_incoming_time TIMESTAMP DEFAULT NULL',
    'ALTER TABLE crm_messages ADD COLUMN agent_id VARCHAR(255) DEFAULT NULL',
    'ALTER TABLE crm_messages ADD COLUMN agent_name VARCHAR(255) DEFAULT NULL'
  ];

  for (const q of queries) {
    try {
      await connection.query(q);
      console.log(`Executed: ${q}`);
    } catch (err) {
      if (err.code === 'ER_DUP_FIELDNAME') {
        console.log(`Skipped (already exists): ${q}`);
      } else {
        console.error(`Error executing ${q}:`, err);
      }
    }
  }

  await connection.end();
  console.log("Migration complete!");
}

runMigration().catch(console.error);
