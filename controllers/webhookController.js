const LeadModel = require('../models/LeadModel');
const DealModel = require('../models/DealModel');
const MessageModel = require('../models/MessageModel');

class WebhookController {
    static async handleIncomingWebhook(req, res) {
        try {
            const { phone, message, contact_name, uid } = req.body;
            
            console.log('--- Incoming Webhook from EasyClient ---');
            console.log(`From: ${contact_name || 'Unknown'} (${phone})`);
            console.log(`Message: ${message}`);
            
            if (!phone || !uid) {
                return res.status(400).json({ error: 'Phone and UID are required' });
            }

            // Check if lead already exists using Model
            const existingLeads = await LeadModel.findByPhone(phone);
            let leadId;
            
            if (existingLeads.length === 0) {
                console.log(`New phone detected! Auto-creating Lead for ${phone}`);
                // Create a new lead via Model
                const result = await LeadModel.create(
                    uid, 
                    contact_name || 'WhatsApp Lead', 
                    phone, 
                    'WhatsApp', 
                    'new'
                );
                
                leadId = result.insertId;
                // Auto-create a Deal of value 0 for this new lead via Model
                await DealModel.create(uid, leadId, 0.00);
                
                console.log(`Lead & Deal created for ${phone}`);
            } else {
                leadId = existingLeads[0].id;
                console.log(`Lead ${phone} already exists.`);
            }

            if (message) {
                const result = await MessageModel.create(leadId, message, 'incoming');
                console.log(`Message saved to CRM history for lead ${leadId}`);
                
                // Real-time WebSockets broadcast to UI
                try {
                    const { getIO } = require('../socket');
                    const io = getIO();
                    if (io) {
                        io.to(uid).emit('crm_new_message', {
                            id: result.insertId,
                            lead_id: leadId,
                            message: message,
                            type: 'incoming',
                            created_at: new Date().toISOString()
                        });
                        console.log(`Real-time update emitted to user ${uid} room`);
                    }
                } catch (socketErr) {
                    console.error('Error emitting real-time socket message:', socketErr);
                }
            }

            res.json({ success: true, message: 'Webhook processed successfully' });
        } catch (error) {
            console.error('Webhook error:', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }
}

module.exports = WebhookController;
