const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { getEasyClientPool } = require('../db');
const SyncEngine = require('../syncEngine');

class AuthController {
    static async login(req, res) {
        try {
            const { email, password } = req.body;

            if (!email || !password) {
                return res.status(400).json({ error: 'Email and password are required' });
            }

            const easyclientPool = getEasyClientPool();
            const corePort = process.env.PORT || 3000;
            const coreUrl = `http://localhost:${corePort}`;

            let role = 'admin';
            let tenantUid = '';
            let agentUid = null;
            let dbUser = null;
            let loginSuccess = false;

            // 1. Attempt authentication via the core EasyClient User Login API
            try {
                const coreUserRes = await fetch(`${coreUrl}/api/user/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password })
                });
                const coreUserData = await coreUserRes.json();
                if (coreUserData && coreUserData.success) {
                    loginSuccess = true;
                    const [users] = await easyclientPool.query(
                        'SELECT * FROM user WHERE email = ?',
                        [email]
                    );
                    if (users.length > 0) {
                        dbUser = users[0];
                        role = dbUser.role || 'admin';
                        tenantUid = dbUser.uid;
                    }
                }
            } catch (err) {
                console.error("CRM Auth: Core user login API request failed:", err.message);
            }

            // 2. Attempt authentication via the core EasyClient Agent Login API
            if (!loginSuccess) {
                try {
                    const coreAgentRes = await fetch(`${coreUrl}/api/agent/login`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email, password })
                    });
                    const coreAgentData = await coreAgentRes.json();
                    if (coreAgentData && coreAgentData.success) {
                        loginSuccess = true;
                        const [agents] = await easyclientPool.query(
                            'SELECT * FROM agents WHERE email = ?',
                            [email]
                        );
                        if (agents.length > 0) {
                            dbUser = agents[0];
                            role = 'agent';
                            tenantUid = dbUser.owner_uid;
                            agentUid = dbUser.uid;
                        }
                    }
                } catch (err) {
                    console.error("CRM Auth: Core agent login API request failed:", err.message);
                }
            }

            if (!loginSuccess || !dbUser) {
                return res.status(401).json({ error: 'Invalid email or password' });
            }

            // Generate JWT token
            const tokenSecret = process.env.JWT_SECRET || 'easycrm_fallback_secret_key';
            const token = jwt.sign(
                { 
                    uid: tenantUid, 
                    agent_uid: agentUid,
                    email: dbUser.email, 
                    name: dbUser.name,
                    role: role
                }, 
                tokenSecret, 
                { expiresIn: '24h' }
            );

            // Trigger historical data sync in the background
            // We don't await this so the user can log in immediately
            SyncEngine.syncHistoricalData(tenantUid).catch(err => {
                console.error(`Failed to sync historical data for ${tenantUid}:`, err);
            });

            res.json({
                success: true,
                message: 'Login successful!',
                token,
                user: {
                    uid: tenantUid,
                    agent_uid: agentUid,
                    name: dbUser.name,
                    email: dbUser.email,
                    role: role
                }
            });

        } catch (error) {
            console.error('Login error:', error);
            res.status(500).json({ error: 'Internal server error during login' });
        }
    }
}

module.exports = AuthController;
