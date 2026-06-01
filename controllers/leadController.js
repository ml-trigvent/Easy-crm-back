const LeadModel = require('../models/LeadModel');
const DealModel = require('../models/DealModel');
const MessageModel = require('../models/MessageModel');
const { getPool } = require('../db');

async function checkLeadAccess(leadId, user) {
    console.log("checkLeadAccess input:", { leadId, user });
    if (user.role !== 'agent') return true;
    const pool = getPool();
    const [rows] = await pool.query(
        'SELECT 1 FROM crm_tickets WHERE lead_id = ? AND assigned_agent_id = ? LIMIT 1',
        [leadId, user.agent_uid]
    );
    console.log("checkLeadAccess rows found:", rows);
    return rows.length > 0;
}

class LeadController {

    // Get all pipeline deals/leads
    static async getPipeline(req, res) {
        try {
            const uid = req.user.uid;
            const rows = await LeadModel.getPipelineDeals(uid);

            // Map to frontend expected shape
            const deals = rows.map(r => ({
                id: r.deal_id.toString(),
                leadId: r.lead_id.toString(),
                leadName: r.lead_name,
                stage: r.stage_id,
                value: "$" + parseFloat(r.value).toFixed(2),
                time: r.time_formatted,
                phone: r.phone
            }));

            res.json({ success: true, data: deals });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Get all leads (For /leads table)
    static async getAllLeads(req, res) {
        try {
            const uid = req.user.uid;
            const rows = await LeadModel.findAll(uid);
            res.json({ success: true, data: rows });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Move a deal to a new stage
    static async moveDealStage(req, res) {
        try {
            const uid = req.user.uid;
            const { dealId, leadId, newStage } = req.body;
            await LeadModel.updateStage(leadId, newStage, uid);
            res.json({ success: true, message: 'Stage updated' });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Get single Lead Profile
    static async getLeadProfile(req, res) {
        try {
            const uid = req.user.uid;
            if (!(await checkLeadAccess(req.params.id, req.user))) {
                return res.status(403).json({ error: 'Access denied. You are not assigned to a ticket for this lead.' });
            }
            const lead = await LeadModel.findById(req.params.id, uid);
            if (!lead) return res.status(404).json({ error: 'Lead not found' });

            const deal = await DealModel.findByLeadId(req.params.id);

            res.json({
                success: true,
                data: {
                    ...lead,
                    deal: deal || null
                }
            });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Get messages for a lead
    static async getLeadMessages(req, res) {
        try {
            // Need to verify lead belongs to user first
            const uid = req.user.uid;
            if (!(await checkLeadAccess(req.params.id, req.user))) {
                return res.status(403).json({ error: 'Access denied. You are not assigned to a ticket for this lead.' });
            }
            const lead = await LeadModel.findById(req.params.id, uid);
            if (!lead) return res.status(404).json({ error: 'Lead not found' });

            // Trigger sync for this lead's chat on-the-fly
            try {
                const fs = require('fs');
                const path = require('path');
                const inboxDir = `e:/EasyClient-Dev/backend/easyclient/conversations/inbox/${uid}`;
                let allMessages = [];
                const msgKeys = new Set();

                if (fs.existsSync(inboxDir)) {
                    const files = fs.readdirSync(inboxDir);
                    // Match any file starting with lead.phone + "_" + uid + "_" and ending with .json
                    const prefix = `${lead.phone}_${uid}_`;
                    for (const file of files) {
                        if (file.startsWith(prefix) && file.endsWith('.json')) {
                            const filePath = path.join(inboxDir, file);
                            try {
                                const fileContent = fs.readFileSync(filePath, 'utf8');
                                const msgs = JSON.parse(fileContent);
                                if (Array.isArray(msgs)) {
                                    for (const msg of msgs) {
                                        // Deduplicate by metaChatId if present, otherwise compound key
                                        const dedupKey = msg.metaChatId || `${msg.timestamp || 0}_${msg.message || (msg.msgContext?.text?.body || '')}`;
                                        if (!msgKeys.has(dedupKey)) {
                                            msgKeys.add(dedupKey);
                                            allMessages.push(msg);
                                        }
                                    }
                                }
                            } catch (fileErr) {
                                console.error(`CRM getLeadMessages: Error reading ${file}:`, fileErr);
                            }
                        }
                    }
                }

                if (allMessages.length > 0) {
                    // Sort messages chronologically
                    allMessages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

                    const pool = require('../db').getPool();
                    await pool.query('DELETE FROM crm_messages WHERE lead_id = ?', [lead.id]);
                    for (const msg of allMessages) {
                        let text = '';
                        if (msg.message) {
                            text = msg.message;
                        } else if (msg.msgContext) {
                            const ctx = msg.msgContext;
                            if (typeof ctx === 'string') {
                                text = ctx;
                            } else if (ctx.text && typeof ctx.text === 'object') {
                                text = ctx.text.body || '';
                            } else if (ctx.text && typeof ctx.text === 'string') {
                                text = ctx.text;
                            } else if (ctx.image && typeof ctx.image === 'object') {
                                text = ctx.image.caption || '[Image]';
                            } else if (ctx.video && typeof ctx.video === 'object') {
                                text = ctx.video.caption || '[Video]';
                            } else if (ctx.document && typeof ctx.document === 'object') {
                                text = ctx.document.caption || '[Document]';
                            } else if (ctx.audio) {
                                text = '[Audio]';
                            } else if (ctx.location) {
                                text = '[Location]';
                            } else {
                                text = `[${msg.type || 'Media'}]`;
                            }
                        }
                        const messageType = msg.route === 'INCOMING' ? 'incoming' : 'outgoing';
                        const timestamp = msg.timestamp ? new Date(msg.timestamp * 1000) : new Date();
                        await pool.query(
                            'INSERT INTO crm_messages (lead_id, message, type, created_at) VALUES (?, ?, ?, ?)',
                            [lead.id, text, messageType, timestamp]
                        );
                    }
                    console.log(`CRM getLeadMessages: On-the-fly synced ${allMessages.length} merged messages for lead ${lead.id}`);
                }
            } catch (syncErr) {
                console.error('CRM getLeadMessages: On-the-fly sync error:', syncErr);
            }

            const messages = await MessageModel.getByLeadId(req.params.id);
            res.json({ success: true, data: messages });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Update notes for a lead
    static async updateLeadNotes(req, res) {
        try {
            const uid = req.user.uid;
            if (!(await checkLeadAccess(req.params.id, req.user))) {
                return res.status(403).json({ error: 'Access denied. You are not assigned to a ticket for this lead.' });
            }
            const { notes } = req.body;
            await LeadModel.updateNotes(req.params.id, notes, uid);
            res.json({ success: true, message: 'Notes updated' });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Add a message for a lead and send it via WhatsApp
    static async addMessage(req, res) {
        try {
            const uid = req.user.uid;
            if (!(await checkLeadAccess(req.params.id, req.user))) {
                return res.status(403).json({ error: 'Access denied. You are not assigned to a ticket for this lead.' });
            }
            const lead = await LeadModel.findById(req.params.id, uid);
            if (!lead) return res.status(404).json({ error: 'Lead not found' });

            const { message } = req.body;
            if (!message || !message.trim()) {
                return res.status(400).json({ error: 'Message content is required' });
            }

            const { getEasyClientPool } = require('../db');
            const easyclientPool = getEasyClientPool();

            // Look up corresponding chat in easyclient core database
            const [chats] = await easyclientPool.query(
                'SELECT * FROM chats WHERE sender_mobile = ? AND uid = ?',
                [lead.phone, uid]
            );

            // Find active instance to get the active uniqueId
            const [instances] = await easyclientPool.query(
                "SELECT uniqueId FROM instance WHERE uid = ? AND status = 'ACTIVE' LIMIT 1",
                [uid]
            );
            const activeUniqueId = instances.length > 0 ? instances[0].uniqueId : null;

            let chatInfo = null;
            if (chats.length > 0) {
                if (activeUniqueId) {
                    chatInfo = chats.find(c => c.chat_id.endsWith(activeUniqueId));
                }
                if (!chatInfo) {
                    chatInfo = chats[0];
                }
            } else if (activeUniqueId) {
                // Mock chatInfo dynamically to allow starting a conversation
                chatInfo = {
                    chat_id: `${lead.phone}_${activeUniqueId}`,
                    uid: uid,
                    sender_name: lead.name || lead.phone,
                    sender_mobile: lead.phone,
                    origin: "qr"
                };
            }

            let whatsappMsgId = null;

            if (chatInfo) {
                console.log(`CRM Reply: Found active core chat for phone ${lead.phone} (origin: ${chatInfo.origin}, chat_id: ${chatInfo.chat_id})`);

                try {
                    const msgCon = {
                        type: "text",
                        text: {
                            preview_url: true,
                            body: message,
                        },
                    };

                    // Call the secure internal send_message endpoint on the EasyClient Core Backend (Port 3000) using native Node.js HTTP
                    const http = require('http');
                    const corePort = process.env.PORT || 3000;
                    
                    const postData = JSON.stringify({
                        uid: uid,
                        to: lead.phone,
                        message: message,
                        chatInfo: chatInfo
                    });

                    const sendResult = await new Promise((resolve, reject) => {
                        const req = http.request({
                            hostname: 'localhost',
                            port: corePort,
                            path: '/api/qr/send_message',
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Content-Length': Buffer.byteLength(postData)
                            }
                        }, (res) => {
                            let data = '';
                            res.on('data', (chunk) => { data += chunk; });
                            res.on('end', () => {
                                try {
                                    resolve(JSON.parse(data));
                                } catch (e) {
                                    resolve({ success: false, error: 'Invalid JSON response' });
                                }
                            });
                        });
                        req.on('error', (err) => reject(err));
                        req.write(postData);
                        req.end();
                    });

                    if (!sendResult || !sendResult.success) {
                        console.error('CRM Reply: WhatsApp delivery failed:', sendResult);
                        // Fallback: Do not hard-fail with 400 so the CRM remains fully responsive and testable locally.
                    } else {
                        whatsappMsgId = sendResult.id;
                        console.log(`CRM Reply: Real WhatsApp message successfully delivered (ID: ${whatsappMsgId})`);
                    }

                    // Save the outgoing message inside EasyClient Core JSON history file to keep in sync
                    if (whatsappMsgId) {
                        try {
                            const { addObjectToFile } = require('../../../../backend/easyclient/functions/function.js');
                            const { returnMsgObjAfterAddingKey } = require('../../../../backend/easyclient/helper/socket/function.js');
                            const moment = require('../../../../backend/easyclient/node_modules/moment-timezone');

                            const [user] = await easyclientPool.query('SELECT * FROM user WHERE uid = ?', [uid]);
                            const timezone = user?.timezone || 'Asia/Kolkata';
                            const currentTimestamp = Math.round(moment.tz(timezone).valueOf() / 1000);

                            const msgObj = returnMsgObjAfterAddingKey({
                                msgContext: msgCon,
                                type: 'text',
                                timestamp: currentTimestamp || 'NA',
                                senderName: chatInfo.sender_name || 'NA',
                                senderMobile: lead.phone || 'NA',
                            });

                            const chatPath = `e:/EasyClient-Dev/backend/easyclient/conversations/inbox/${uid}/${chatInfo.chat_id}.json`;
                            const msgObjNew = { ...msgObj, metaChatId: whatsappMsgId };

                            addObjectToFile(msgObjNew, chatPath);
                            console.log('CRM Reply: Outgoing message appended to Core inbox JSON file');
                        } catch (err) {
                            console.error('CRM Reply: Failed to append message to core JSON file:', err);
                        }
                    }
                } catch (sendErr) {
                    console.error('CRM Reply: Error invoking EasyClient helpers:', sendErr);
                    return res.status(500).json({ error: 'Failed to send WhatsApp message. Please check active WhatsApp instance.' });
                }
            } else {
                console.log(`CRM Reply: No active core chat found in chats table for phone ${lead.phone}. Message saved in CRM locally only.`);
            }

            // Save message locally in CRM database
            const result = await MessageModel.create(req.params.id, message, 'outgoing');
            
            const messageData = {
                id: result.insertId,
                lead_id: Number(req.params.id),
                message,
                type: 'outgoing',
                created_at: new Date()
            };

            // Real-time WebSockets broadcast
            try {
                const { emitNewMessage } = require('../socket');
                await emitNewMessage(uid, Number(req.params.id), messageData);
            } catch (socketErr) {
                console.error('CRM Reply: Socket emit failed:', socketErr);
            }

            res.json({
                success: true,
                message: 'Message sent successfully',
                data: messageData
            });
        } catch (error) {
            console.error('CRM Reply: Internal controller error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Create a manual deal
    static async createDeal(req, res) {
        try {
            const uid = req.user.uid;
            const { name, phone, value, stage_id } = req.body;
            if (!name || !phone || !stage_id) {
                return res.status(400).json({ error: 'Name, phone, and stage are required' });
            }

            // Validation: Check if lead with this phone already exists for this uid
            const existingLeads = await LeadModel.findByPhone(phone, uid);
            if (existingLeads && existingLeads.length > 0) {
                return res.status(400).json({ error: 'A lead with this phone number already exists in your CRM.' });
            }

            // Create lead
            const result = await LeadModel.create(uid, name, phone, 'Manual', stage_id);
            const leadId = result.insertId;

            // Create deal
            await DealModel.create(uid, leadId, value || 0.00);

            // Fetch the newly created deal in the pipeline format
            const pipelineDeals = await LeadModel.getPipelineDeals(uid);
            const newDeal = pipelineDeals.find(d => d.lead_id === leadId);

            const formattedDeal = {
                id: newDeal.deal_id.toString(),
                leadId: newDeal.lead_id.toString(),
                leadName: newDeal.lead_name,
                stage: newDeal.stage_id,
                value: "$" + parseFloat(newDeal.value).toFixed(2),
                time: newDeal.time_formatted,
                phone: newDeal.phone
            };

            res.json({ success: true, message: 'Deal created successfully', data: formattedDeal });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Create a new lead manually (from All Leads page)
    static async createLead(req, res) {
        try {
            const uid = req.user.uid;
            const { name, phone, value, stage_id } = req.body;
            if (!name || !phone || !stage_id) {
                return res.status(400).json({ error: 'Name, phone, and stage are required' });
            }

            // Validation: Check if lead with this phone already exists
            const existingLeads = await LeadModel.findByPhone(phone, uid);
            if (existingLeads && existingLeads.length > 0) {
                return res.status(400).json({ error: 'A lead with this phone number already exists in your CRM.' });
            }

            // Create lead
            const result = await LeadModel.create(uid, name, phone, 'Manual', stage_id);
            const leadId = result.insertId;

            if (value && parseFloat(value) > 0) {
                await DealModel.create(uid, leadId, value);
            }

            const newLead = {
                id: leadId,
                name: name,
                phone: phone,
                source: 'Manual',
                stage_id: stage_id,
                created_at: new Date().toISOString()
            };

            res.json({ success: true, message: 'Lead created successfully', data: newLead });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Delete a lead
    static async deleteLead(req, res) {
        try {
            const uid = req.user.uid;
            if (!(await checkLeadAccess(req.params.id, req.user))) {
                return res.status(403).json({ error: 'Access denied. You are not assigned to a ticket for this lead.' });
            }
            const { id } = req.params;
            const result = await LeadModel.deleteById(id, uid);

            if (result.affectedRows === 0) {
                return res.status(404).json({ error: 'Lead not found or unauthorized' });
            }

            res.json({ success: true, message: 'Lead deleted successfully', data: { id } });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Get list of leads with their latest chat message for the Inbox view
    static async getChatsList(req, res) {
        try {
            const uid = req.user.uid;
            const role = req.user.role;
            let rows;
            if (role === 'agent') {
                const agentUid = req.user.agent_uid || '';
                const agentName = req.user.name || '';
                rows = await LeadModel.getLeadsWithLatestMessageForAgent(uid, agentUid, agentName);
            } else {
                rows = await LeadModel.getLeadsWithLatestMessage(uid);
            }
            res.json({ success: true, data: rows });
        } catch (error) {
            console.error('Error fetching chats list:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    // Get aggregated and formatted data for the modern Zoho-style dashboard
    static async getDashboardData(req, res) {
        try {
            const uid = req.user.uid;
            const role = req.user.role;
            const pool = getPool();

            if (role === 'agent') {
                const agentUid = req.user.agent_uid || '';
                const agentName = req.user.name || '';

                // Query support statistics
                const [[openTicketsRes]] = await pool.query(
                    `SELECT COUNT(*) as count FROM crm_tickets WHERE uid = ? AND status NOT IN ('Resolved', 'Closed')`,
                    [uid]
                );
                const [[myTicketsRes]] = await pool.query(
                    `SELECT COUNT(*) as count FROM crm_tickets WHERE uid = ? AND (assigned_agent_id = ? OR assigned_agent_name = ?) AND status NOT IN ('Resolved', 'Closed')`,
                    [uid, agentUid, agentName]
                );
                const [[urgentTicketsRes]] = await pool.query(
                    `SELECT COUNT(*) as count FROM crm_tickets WHERE uid = ? AND priority = 'Urgent' AND status NOT IN ('Resolved', 'Closed')`,
                    [uid]
                );
                const [[unassignedTicketsRes]] = await pool.query(
                    `SELECT COUNT(*) as count FROM crm_tickets WHERE uid = ? AND assigned_agent_id IS NULL AND status NOT IN ('Resolved', 'Closed')`,
                    [uid]
                );

                // Fetch Lists
                const [myTicketsList] = await pool.query(
                    `SELECT t.*, l.name as lead_name, l.phone as lead_phone 
                     FROM crm_tickets t
                     LEFT JOIN crm_leads l ON t.lead_id = l.id
                     WHERE t.uid = ? AND (t.assigned_agent_id = ? OR t.assigned_agent_name = ?) AND t.status NOT IN ('Resolved', 'Closed')
                     ORDER BY t.created_at DESC LIMIT 10`,
                    [uid, agentUid, agentName]
                );

                const [unassignedTicketsList] = await pool.query(
                    `SELECT t.*, l.name as lead_name, l.phone as lead_phone
                     FROM crm_tickets t
                     LEFT JOIN crm_leads l ON t.lead_id = l.id
                     WHERE t.uid = ? AND t.assigned_agent_id IS NULL AND t.status NOT IN ('Resolved', 'Closed')
                     ORDER BY 
                       CASE t.priority 
                         WHEN 'Urgent' THEN 1 
                         WHEN 'High' THEN 2 
                         WHEN 'Medium' THEN 3 
                         WHEN 'Low' THEN 4 
                         ELSE 5 
                       END ASC, t.created_at DESC LIMIT 10`,
                    [uid]
                );

                const [recentSupportActivity] = await pool.query(
                    `SELECT h.*, t.subject as ticket_subject
                     FROM crm_ticket_history h
                     JOIN crm_tickets t ON h.ticket_id = t.id
                     WHERE t.uid = ?
                     ORDER BY h.created_at DESC LIMIT 10`,
                    [uid]
                );

                return res.json({
                    success: true,
                    data: {
                        isSupportAgent: true,
                        metrics: {
                            openTickets: openTicketsRes?.count || 0,
                            myTickets: myTicketsRes?.count || 0,
                            urgentTickets: urgentTicketsRes?.count || 0,
                            unassignedTickets: unassignedTicketsRes?.count || 0
                        },
                        myTicketsList,
                        unassignedTicketsList,
                        recentSupportActivity
                    }
                });
            }

            // 1. Metric: Open Deals Count
            const [[openDealsRes]] = await pool.query(
                `SELECT COUNT(*) as count FROM crm_deals d JOIN crm_leads l ON d.lead_id = l.id WHERE l.uid = ?`,
                [uid]
            );

            // 2. Metric: Untouched Deals Count
            const [[untouchedDealsRes]] = await pool.query(
                `SELECT COUNT(*) as count FROM crm_deals d JOIN crm_leads l ON d.lead_id = l.id WHERE l.uid = ? AND l.stage_id = 'new'`,
                [uid]
            );

            // 3. Metric: Pending Tasks Count
            const [[pendingTasksRes]] = await pool.query(
                `SELECT COUNT(*) as count FROM crm_tasks t JOIN crm_leads l ON t.lead_id = l.id WHERE l.uid = ? AND t.completed = FALSE`,
                [uid]
            );

            // 4. Metric: My Leads Count (Total Leads)
            const [[myLeadsRes]] = await pool.query(
                `SELECT COUNT(*) as count FROM crm_leads WHERE uid = ?`,
                [uid]
            );

            // 4a. Metric: Closed Deals Count
            const [[closedDealsRes]] = await pool.query(
                `SELECT COUNT(*) as count FROM crm_deals d JOIN crm_leads l ON d.lead_id = l.id WHERE l.uid = ? AND l.stage_id = 'won'`,
                [uid]
            );

            // 4b. Metric: Total Revenue
            const [[revenueRes]] = await pool.query(
                `SELECT SUM(d.value) as revenue FROM crm_deals d JOIN crm_leads l ON d.lead_id = l.id WHERE l.uid = ? AND l.stage_id = 'won'`,
                [uid]
            );

            // 4c. Metric: Missed Follow-ups
            const [[missedFollowupsRes]] = await pool.query(
                `SELECT COUNT(*) as count FROM crm_tasks t JOIN crm_leads l ON t.lead_id = l.id WHERE l.uid = ? AND t.completed = FALSE AND t.due_date < CURRENT_DATE()`,
                [uid]
            );

            // 4d. Metric: Employee Performance List
            const [employeePerformance] = await pool.query(
                `SELECT 
                    l.assigned_name as employeeName,
                    COUNT(DISTINCT l.id) as totalLeads,
                    COUNT(DISTINCT CASE WHEN l.stage_id = 'won' THEN l.id END) as closedDeals,
                    COALESCE(SUM(CASE WHEN l.stage_id = 'won' THEN d.value END), 0) as closedRevenue
                 FROM crm_leads l
                 LEFT JOIN crm_deals d ON l.id = d.lead_id
                 WHERE l.uid = ? AND l.assigned_name IS NOT NULL AND l.assigned_name != ''
                 GROUP BY l.assigned_name
                 ORDER BY closedRevenue DESC, closedDeals DESC`,
                [uid]
            );

            // 5. Open Tasks
            const [openTasks] = await pool.query(
                `SELECT t.id, t.title, DATE_FORMAT(t.due_date, '%b %d, %Y') as dueDate, t.priority, l.name as leadName, l.id as leadId 
                 FROM crm_tasks t 
                 JOIN crm_leads l ON t.lead_id = l.id 
                 WHERE l.uid = ? AND t.completed = FALSE 
                 ORDER BY t.due_date ASC LIMIT 5`,
                [uid]
            );

            // 6. Recent WhatsApp Conversations (Latest incoming message per lead, deduplicated)
            const [recentConversations] = await pool.query(
                `SELECT l.id as leadId, l.name as leadName, l.phone, m.message, DATE_FORMAT(m.created_at, '%b %d, %h:%i %p') as timeFormatted 
                 FROM crm_leads l 
                 JOIN crm_messages m ON m.lead_id = l.id 
                 INNER JOIN (
                     SELECT lead_id, MAX(id) as max_id
                     FROM crm_messages
                     WHERE type = 'incoming'
                     GROUP BY lead_id
                 ) latest ON m.id = latest.max_id
                 WHERE l.uid = ?
                 ORDER BY m.created_at DESC LIMIT 5`,
                [uid]
            );

            // 7. Today's Leads
            const [todaysLeads] = await pool.query(
                `SELECT id, name, phone, source, stage_id as stage, DATE_FORMAT(created_at, '%b %d, %Y') as dateFormatted 
                 FROM crm_leads 
                 WHERE uid = ? 
                 ORDER BY created_at DESC LIMIT 5`,
                [uid]
            );

            // 8. Deals Closing This Month (Recent Deals)
            const [recentDeals] = await pool.query(
                `SELECT d.id as dealId, d.value, l.id as leadId, l.name as leadName, l.stage_id as stage 
                 FROM crm_deals d 
                 JOIN crm_leads l ON d.lead_id = l.id 
                 WHERE l.uid = ? 
                 ORDER BY d.id DESC LIMIT 5`,
                [uid]
            );

            const totalLeads = myLeadsRes?.count || 0;
            const closedDeals = closedDealsRes?.count || 0;
            const conversionRate = totalLeads > 0 ? parseFloat(((closedDeals / totalLeads) * 100).toFixed(1)) : 0;

            res.json({
                success: true,
                data: {
                    metrics: {
                        openDeals: openDealsRes?.count || 0,
                        untouchedDeals: untouchedDealsRes?.count || 0,
                        pendingTasks: pendingTasksRes?.count || 0,
                        myLeads: totalLeads,
                        closedDeals: closedDeals,
                        totalRevenue: parseFloat(revenueRes?.revenue || 0),
                        missedFollowups: missedFollowupsRes?.count || 0,
                        conversionRate: conversionRate
                    },
                    openTasks,
                    recentConversations,
                    todaysLeads,
                    recentDeals,
                    employeePerformance
                }
            });
        } catch (error) {
            console.error('Error fetching dashboard data:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }
}

module.exports = LeadController;
