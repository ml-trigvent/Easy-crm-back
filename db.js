const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../backend/easyclient/.env') });

let pool;
let easyclientPool;

async function initDB() {
  try {
    // 1. Initial connection (no database specified) to create the DB if needed
    const initialConnection = await mysql.createConnection({
      host: process.env.DBHOST || '127.0.0.1',
      port: process.env.DBPORT || 3306,
      user: process.env.DBUSER || 'root',
      password: process.env.DBPASS || ''
    });

    console.log("Checking for independent CRM database...");
    await initialConnection.query(`CREATE DATABASE IF NOT EXISTS easy_crm`);
    await initialConnection.end();

    // 2. Create the actual connection pool permanently pointing to easy_crm
    pool = mysql.createPool({
      host: process.env.DBHOST || '127.0.0.1',
      port: process.env.DBPORT || 3306,
      user: process.env.DBUSER || 'root',
      password: process.env.DBPASS || '',
      database: 'easy_crm',
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0
    });

    // 3. Create the EasyClient Core pool
    easyclientPool = mysql.createPool({
      host: process.env.DBHOST || '127.0.0.1',
      port: process.env.DBPORT || 3306,
      user: process.env.DBUSER || 'root',
      password: process.env.DBPASS || '',
      database: process.env.DBNAME || 'easyclient', // The main DB from core .env
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0
    });

    const connection = await pool.getConnection();
    console.log("Connected to independent database 'easy_crm' successfully.");

    // Create Stages Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_stages (
        id VARCHAR(50) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        color VARCHAR(50) DEFAULT '#3b82f6',
        position INT DEFAULT 0
      )
    `);

    // Seed and update the 3-stage pipeline
    const defaultStages = [
      { id: 'new', name: 'New Inquiry', color: '#3b82f6', position: 1 },
      { id: 'contacted', name: 'Contacted', color: '#f59e0b', position: 2 },
      { id: 'won', name: 'Closed Deal', color: '#10b981', position: 3 }
    ];

    for (const stage of defaultStages) {
      await connection.query(`
        INSERT INTO crm_stages (id, name, color, position)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE name = VALUES(name), color = VALUES(color), position = VALUES(position)
      `, [stage.id, stage.name, stage.color, stage.position]);
    }

    // Create Leads Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_leads (
        id INT AUTO_INCREMENT PRIMARY KEY,
        uid VARCHAR(255) NOT NULL,
        name VARCHAR(255) NOT NULL,
        phone VARCHAR(50) NOT NULL,
        email VARCHAR(255),
        source VARCHAR(100) DEFAULT 'WhatsApp',
        stage_id VARCHAR(50) DEFAULT 'new',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (stage_id) REFERENCES crm_stages(id) ON DELETE SET NULL,
        UNIQUE KEY unique_phone_uid (phone, uid)
      )
    `);

    // Migration to safely transition from global unique phone to composite unique (phone, uid)
    try {
      await connection.query('ALTER TABLE crm_leads DROP INDEX phone');
    } catch (err) {
      // Ignore if index doesn't exist
    }

    try {
      await connection.query('ALTER TABLE crm_leads ADD UNIQUE KEY unique_phone_uid (phone, uid)');
    } catch (err) {
      if (err.code !== 'ER_DUP_KEYNAME') throw err;
    }

    // Add notes column if it doesn't exist (safe approach for MySQL < 8.0 without IF NOT EXISTS)
    try {
      await connection.query('ALTER TABLE crm_leads ADD COLUMN notes TEXT DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    try {
      await connection.query('ALTER TABLE crm_leads ADD COLUMN assigned_to VARCHAR(255) DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    try {
      await connection.query('ALTER TABLE crm_leads ADD COLUMN assigned_name VARCHAR(255) DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    try {
      await connection.query('ALTER TABLE crm_leads ADD COLUMN response_time_seconds INT DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    try {
      await connection.query('ALTER TABLE crm_leads ADD COLUMN last_incoming_time TIMESTAMP NULL DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    // Create Deals Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_deals (
        id INT AUTO_INCREMENT PRIMARY KEY,
        uid VARCHAR(255) NOT NULL,
        lead_id INT NOT NULL,
        value DECIMAL(10,2) DEFAULT 0.00,
        FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE
      )
    `);

    // Create Messages Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        lead_id INT NOT NULL,
        message TEXT NOT NULL,
        type ENUM('incoming', 'outgoing') DEFAULT 'incoming',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE
      )
    `);

    try {
      await connection.query('ALTER TABLE crm_messages ADD COLUMN agent_id VARCHAR(255) DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    try {
      await connection.query('ALTER TABLE crm_messages ADD COLUMN agent_name VARCHAR(255) DEFAULT NULL');
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }

    // Create Tasks Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_tasks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        lead_id INT NOT NULL,
        title VARCHAR(255) NOT NULL,
        priority ENUM('Low', 'Medium', 'High') DEFAULT 'Medium',
        due_date DATE NOT NULL,
        completed BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE
      )
    `);

    // Create crm_deleted_leads table to keep track of user-deleted leads
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_deleted_leads (
        phone VARCHAR(50) NOT NULL,
        uid VARCHAR(255) NOT NULL,
        PRIMARY KEY (phone, uid)
      )
    `);

    // Create Tickets Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_tickets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        uid VARCHAR(255) NOT NULL,
        lead_id INT NOT NULL,
        subject VARCHAR(255) NOT NULL,
        description TEXT NOT NULL,
        priority ENUM('Low', 'Medium', 'High', 'Urgent') DEFAULT 'Medium',
        status ENUM('Open', 'In Progress', 'Resolved', 'Closed') DEFAULT 'Open',
        assigned_agent_id VARCHAR(255) DEFAULT NULL,
        assigned_agent_name VARCHAR(255) DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE
      )
    `);

    // Create Ticket History Table inside easy_crm
    await connection.query(`
      CREATE TABLE IF NOT EXISTS crm_ticket_history (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_id INT NOT NULL,
        action VARCHAR(255) NOT NULL,
        agent_name VARCHAR(255) DEFAULT NULL,
        comment TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (ticket_id) REFERENCES crm_tickets(id) ON DELETE CASCADE
      )
    `);

    // Reassign leads in retired stages and delete them to keep layout clean
    try {
      await connection.query("UPDATE crm_leads SET stage_id = 'contacted' WHERE stage_id IN ('demo', 'negotiation')");
      await connection.query("UPDATE crm_leads SET stage_id = 'won' WHERE stage_id = 'payment'");
      await connection.query("DELETE FROM crm_stages WHERE id IN ('demo', 'negotiation', 'payment')");
      console.log("Automatically synchronized and cleaned retired stages ('demo', 'negotiation', 'payment') on boot.");
    } catch (err) {
      console.error("Error migrating retired stages on boot:", err);
    }

    connection.release();
    console.log("CRM tables initialized successfully in new database.");

  } catch (error) {
    console.error("Database initialization failed: ", error);
  }
}

// Export a proxy function to always return the pool, 
// since we now initialize it asynchronously.
module.exports = {
  getPool: () => pool,
  getEasyClientPool: () => easyclientPool,
  initDB
};
