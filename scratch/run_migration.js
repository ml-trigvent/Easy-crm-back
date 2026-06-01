const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');

// Load environment variables from EasyClient Core .env
const envPath = path.resolve(__dirname, '../../../../backend/easyclient/.env');
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
  console.log("Loaded core .env successfully.");
} else {
  console.log("No core .env found at specified path, using defaults.");
}

async function run() {
  let connection;
  try {
    connection = await mysql.createConnection({
      host: process.env.DBHOST || '127.0.0.1',
      port: process.env.DBPORT || 3306,
      user: process.env.DBUSER || 'root',
      password: process.env.DBPASS || '',
      database: 'easy_crm'
    });

    console.log("Connected to easy_crm database successfully.");

    // Migrate any leads in 'payment' stage to 'won' stage
    const [updateLeadsResult] = await connection.query(
      "UPDATE crm_leads SET stage_id = 'won' WHERE stage_id = 'payment'"
    );
    console.log(`Leads migrated from payment to won: ${updateLeadsResult.affectedRows}`);

    // Delete 'payment' stage from crm_stages
    const [deleteStageResult] = await connection.query(
      "DELETE FROM crm_stages WHERE id = 'payment'"
    );
    console.log(`Deleted payment stage: ${deleteStageResult.affectedRows}`);

    console.log("Migration executed successfully!");
  } catch (err) {
    console.error("Migration failed:", err);
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

run();
