const cron = require('node-cron');
const { getPool, getEasyClientPool } = require('./db');
const LeadModel = require('./models/LeadModel');
const DealModel = require('./models/DealModel');
const MessageModel = require('./models/MessageModel');

// A simple in-memory or database-backed tracker for last sync
// For simplicity in this implementation, we will query the latest message timestamp from the CRM DB
class SyncEngine {
    static async getLatestSyncTimestamp() {
        try {
            const pool = getPool();
            const [rows] = await pool.query('SELECT MAX(created_at) as last_sync FROM crm_messages');
            if (rows.length > 0 && rows[0].last_sync) {
                return rows[0].last_sync;
            }
            return new Date(0); // If empty, start from epoch
        } catch (error) {
            console.error('Error getting latest sync timestamp:', error);
            return new Date(0);
        }
    }

    static async processChats(chats) {
        for (const chat of chats) {
            try {
                // Determine the contact name and phone from the chat record.
                // Depending on the easyclient schema, sender_mobile or user_mobile is used.
                // The contact table could be joined, but we'll try to extract what we have.
                const phone = chat.sender_mobile || chat.user_mobile || chat.chat_id.split('@')[0];
                const uid = chat.uid;
                if (!phone || !uid) continue;

                const messageText = chat.latest_message || 'New Conversation';
                // Assuming last_message_came is the timestamp of the message
                const messageDate = chat.last_message_came ? new Date(chat.last_message_came * 1000) : new Date();

                // Check if lead already exists using Model
                const existingLeads = await LeadModel.findByPhone(phone, uid);
                let leadId;

                if (existingLeads.length === 0) {
                    // Check if phone number was explicitly deleted by the user
                    const pool = getPool();
                    const [deletedCheck] = await pool.query('SELECT 1 FROM crm_deleted_leads WHERE phone = ? AND uid = ?', [phone, uid]);
                    if (deletedCheck.length > 0) {
                        console.log(`SyncEngine: Phone ${phone} was deleted by user. Skipping lead auto-creation.`);
                        continue;
                    }

                    // Only auto-create leads for new numbers if they actually replied (INCOMING)
                    let isIncoming = false;
                    try {
                        const lastMsgObj = typeof chat.last_message === 'string' ? JSON.parse(chat.last_message) : chat.last_message;
                        if (lastMsgObj && lastMsgObj.route === 'INCOMING') {
                            isIncoming = true;
                        }
                    } catch (e) {
                        isIncoming = false;
                    }

                    if (!isIncoming) {
                        console.log(`SyncEngine: Outgoing message detected for new phone ${phone} (No reply yet). Skipping lead auto-creation.`);
                        continue;
                    }

                    console.log(`SyncEngine: New phone with incoming reply detected! Auto-creating Lead for ${phone}`);
                    // Create a new lead via Model
                    const result = await LeadModel.create(
                        uid,
                        chat.sender_name || 'WhatsApp Lead',
                        phone,
                        'WhatsApp',
                        'new'
                    );

                    leadId = result.insertId;
                    // Auto-create a Deal of value 0 for this new lead via Model
                    await DealModel.create(uid, leadId, 0.00);

                    console.log(`SyncEngine: Lead & Deal created for ${phone}`);
                } else {
                    leadId = existingLeads[0].id;
                }

                // Sync full message history from core JSON conversations if available (prefix matched & chronologically merged)
                const fs = require('fs');
                const path = require('path');
                const inboxDir = `e:/EasyClient-Dev/backend/easyclient/conversations/inbox/${uid}`;
                let allMessages = [];
                const msgKeys = new Set();

                if (fs.existsSync(inboxDir)) {
                    const files = fs.readdirSync(inboxDir);
                    const prefix = `${phone}_${uid}_`;
                    for (const file of files) {
                        if (file.startsWith(prefix) && file.endsWith('.json')) {
                            const filePath = path.join(inboxDir, file);
                            try {
                                const fileContent = fs.readFileSync(filePath, 'utf8');
                                const msgs = JSON.parse(fileContent);
                                if (Array.isArray(msgs)) {
                                    for (const msg of msgs) {
                                        const dedupKey = msg.metaChatId || `${msg.timestamp || 0}_${msg.message || (msg.msgContext?.text?.body || '')}`;
                                        if (!msgKeys.has(dedupKey)) {
                                            msgKeys.add(dedupKey);
                                            allMessages.push(msg);
                                        }
                                    }
                                }
                            } catch (fileErr) {
                                console.error(`SyncEngine: Error reading ${file}:`, fileErr);
                            }
                        }
                    }
                }

                let messagesSynced = false;
                const pool = getPool();

                if (allMessages.length > 0) {
                    try {
                        // Sort messages chronologically
                        allMessages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

                        // Clear old messages for this lead to avoid duplicates
                        await pool.query('DELETE FROM crm_messages WHERE lead_id = ?', [leadId]);

                        let lastInsertedMsg = null;

                        // Insert all messages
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

                            const [result] = await pool.query(
                                'INSERT INTO crm_messages (lead_id, message, type, created_at) VALUES (?, ?, ?, ?)',
                                [leadId, text, messageType, timestamp]
                            );

                            lastInsertedMsg = {
                                id: result.insertId,
                                lead_id: leadId,
                                message: text,
                                type: messageType,
                                created_at: timestamp
                            };
                        }

                        // Emit the last inserted message if it is an INCOMING message
                        if (lastInsertedMsg && lastInsertedMsg.type === 'incoming') {
                            try {
                                const { emitNewMessage } = require('./socket');
                                await emitNewMessage(uid, leadId, lastInsertedMsg);
                            } catch (socketErr) {
                                console.error('SyncEngine: Socket emit failed:', socketErr);
                            }
                        }

                        console.log(`SyncEngine: Synced ${allMessages.length} merged messages for lead ${leadId}`);
                        messagesSynced = true;
                    } catch (err) {
                        console.error('SyncEngine: Failed to sync merged JSON history:', err);
                    }
                }

                // Fallback: If no JSON file was synced, save the single latest database message
                if (!messagesSynced && messageText) {
                    const [existingMsgs] = await pool.query(
                        'SELECT id FROM crm_messages WHERE lead_id = ? AND message = ? AND created_at = ?',
                        [leadId, messageText, messageDate]
                    );

                    if (existingMsgs.length === 0) {
                        await pool.query(
                            'INSERT INTO crm_messages (lead_id, message, type, created_at) VALUES (?, ?, ?, ?)',
                            [leadId, messageText, 'incoming', messageDate]
                        );
                        console.log(`SyncEngine: Saved single message fallback for lead ${leadId}`);
                    }
                }
            } catch (err) {
                console.error('SyncEngine: Error processing individual chat:', err);
            }
        }
    }

    static async syncHistoricalData(uid) {
        try {
            console.log(`SyncEngine: Starting historical data sync for uid: ${uid}`);
            const easyclientPool = getEasyClientPool();

            // Query all historical chats for this uid
            const [chats] = await easyclientPool.query(
                'SELECT * FROM chats WHERE uid = ? ORDER BY last_message_came ASC',
                [uid]
            );

            console.log(`SyncEngine: Found ${chats.length} historical chats for uid ${uid}`);

            await SyncEngine.processChats(chats);
            console.log(`SyncEngine: Historical data sync completed for uid: ${uid}`);
            return { success: true, count: chats.length };
        } catch (error) {
            console.error('SyncEngine: Error in historical data sync:', error);
            throw error;
        }
    }

    static async runPollingJob() {
        try {
            const lastSyncDate = await SyncEngine.getLatestSyncTimestamp();
            const lastSyncSec = Math.floor(new Date(lastSyncDate).getTime() / 1000);
            const easyclientPool = getEasyClientPool();

            // Fetch new or updated chats
            // We use '>= ' instead of '>' to ensure we don't miss anything that happened exactly on that millisecond,
            // though processChats has a duplicate check to mitigate duplicates.
            const [newChats] = await easyclientPool.query(
                'SELECT * FROM chats WHERE last_message_came > ? ORDER BY last_message_came ASC',
                [lastSyncSec]
            );

            if (newChats.length > 0) {
                console.log(`SyncEngine: Found ${newChats.length} new or updated chats since ${lastSyncDate}`);
                await SyncEngine.processChats(newChats);
            }
        } catch (error) {
            console.error('SyncEngine: Error running polling job:', error);
        }
    }

    static start() {
        console.log('SyncEngine: Starting background polling engine (every 10 seconds)...');
        // Run every 10 seconds
        cron.schedule('*/10 * * * * *', () => {
            SyncEngine.runPollingJob();
        });
    }
}

module.exports = SyncEngine;
