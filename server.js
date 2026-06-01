const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../backend/easyclient/.env') });
const express = require('express');
const cors = require('cors');
const http = require('http');
const { getPool, initDB } = require('./db');
const { initSocket } = require('./socket');

const app = express();
const server = http.createServer(app);
const PORT = 4000;

app.use(cors());
app.use(express.json());

// Initialize Database connection and tables
// We will await this before starting the server

const authRoutes = require('./routes/authRoutes');
const webhookRoutes = require('./routes/webhookRoutes');
const leadRoutes = require('./routes/leadRoutes');
const SyncEngine = require('./syncEngine');

// Mount routes
app.use('/api/auth', authRoutes);
app.use('/webhook', webhookRoutes);
app.use('/api', leadRoutes);

initDB().then(() => {
    // Initialize WebSockets server
    initSocket(server);
    
    // Start background sync engine
    SyncEngine.start();
    
    server.listen(PORT, () => {
        console.log("CRM Plugin Backend listening on port " + PORT);
    });
}).catch(err => {
    console.error("Failed to initialize database:", err);
});
