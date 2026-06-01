const socketIO = require('socket.io');
const jwt = require('jsonwebtoken');

let io;

function initSocket(server) {
    io = socketIO(server, {
        cors: {
            origin: "*", // Allow all origins for local plugin development/testing
            methods: ["GET", "POST"]
        }
    });

    const jwtSecret = process.env.JWTKEY || 'secret';

    // Socket.IO middleware for authentication
    io.use((socket, next) => {
        const token = socket.handshake.auth?.token || socket.handshake.query?.token;
        if (!token) {
            console.warn("CRM Sockets: Authentication failed, token missing");
            return next(new Error("Unauthorized"));
        }

        try {
            const user = jwt.verify(token, jwtSecret);
            socket.user = user;
            next();
        } catch (error) {
            console.warn("CRM Sockets: Authentication failed, token invalid");
            return next(new Error("Forbidden"));
        }
    });

    io.on('connection', (socket) => {
        const user = socket.user;
        const uid = user.uid;

        if (user.role === 'agent') {
            const agentRoom = `agent_${user.agent_uid}`;
            socket.join(agentRoom);
            console.log(`CRM Sockets: Active agent connected (AgentUID: ${user.agent_uid})`);
        } else {
            // Join a secure private room named after the User's UID (Admins/Owners)
            socket.join(uid);
            console.log(`CRM Sockets: Active user connected (UID: ${uid})`);
        }

        socket.on('disconnect', () => {
            console.log(`CRM Sockets: User disconnected`);
        });
    });

    return io;
}

function getIO() {
    return io;
}

async function emitNewMessage(uid, leadId, messageData) {
    if (!io) return;

    // 1. Emit to admin/owner room
    io.to(uid).emit('crm_new_message', messageData);
    console.log(`CRM Sockets: Emitted real-time message to admin room ${uid}`);

    // 2. Query any tickets associated with this lead to find the assigned agent
    try {
        const pool = require('./db').getPool();
        const [tickets] = await pool.query(
            'SELECT assigned_agent_id FROM crm_tickets WHERE lead_id = ? AND assigned_agent_id IS NOT NULL',
            [leadId]
        );
        for (const ticket of tickets) {
            const agentRoom = `agent_${ticket.assigned_agent_id}`;
            io.to(agentRoom).emit('crm_new_message', messageData);
            console.log(`CRM Sockets: Emitted real-time message to agent room ${agentRoom}`);
        }
    } catch (err) {
        console.error('CRM Sockets: Error querying assigned agents for lead:', err);
    }
}

module.exports = {
    initSocket,
    getIO,
    emitNewMessage
};
