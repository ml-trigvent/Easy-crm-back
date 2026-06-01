const TicketModel = require('../models/TicketModel');
const { getEasyClientPool } = require('../db');

class TicketController {
    static async getTickets(req, res) {
        try {
            const uid = req.user.uid;
            const role = req.user.role;
            const agentUid = req.user.agent_uid || null;
            const agentName = req.user.name || null;

            const tickets = await TicketModel.findAll(uid, role, agentUid, agentName);
            res.json({ success: true, data: tickets });
        } catch (error) {
            console.error('Error fetching tickets:', error);
            res.status(500).json({ error: 'Failed to retrieve tickets' });
        }
    }

    static async createTicket(req, res) {
        try {
            const uid = req.user.uid;
            const { lead_id, subject, description, priority, status, assigned_agent_id, assigned_agent_name } = req.body;

            if (!lead_id || !subject || !description) {
                return res.status(400).json({ error: 'lead_id, subject, and description are required' });
            }

            const ticketId = await TicketModel.create(
                uid,
                lead_id,
                subject,
                description,
                priority || 'Medium',
                status || 'Open',
                assigned_agent_id || null,
                assigned_agent_name || null
            );

            const newTicket = await TicketModel.findById(ticketId, uid);
            res.status(211).json({ success: true, data: newTicket });
        } catch (error) {
            console.error('Error creating ticket:', error);
            res.status(500).json({ error: 'Failed to create support ticket' });
        }
    }

    static async updateTicket(req, res) {
        try {
            const uid = req.user.uid;
            const id = req.params.id;
            const role = req.user.role;
            const agentUid = req.user.agent_uid;

            // Fetch the existing ticket first to verify ownership
            const existingTicket = await TicketModel.findById(id, uid);
            if (!existingTicket) {
                return res.status(404).json({ error: 'Ticket not found' });
            }

            // If the user is an agent, verify they are assigned to it
            if (role === 'agent') {
                const isAssignedToMe = existingTicket.assigned_agent_id === agentUid;
                if (!isAssignedToMe) {
                    return res.status(403).json({ error: 'Access denied. You can only update tickets assigned to you.' });
                }
            }

            const updaterName = req.user.name || 'Agent';
            const updatedTicket = await TicketModel.update(id, uid, req.body, updaterName);
            res.json({ success: true, data: updatedTicket });
        } catch (error) {
            console.error('Error updating ticket:', error);
            res.status(500).json({ error: error.message || 'Failed to update ticket' });
        }
    }

    static async getTicketHistory(req, res) {
        try {
            const uid = req.user.uid;
            const id = req.params.id;

            // Make sure the ticket belongs to this tenant
            const ticket = await TicketModel.findById(id, uid);
            if (!ticket) {
                return res.status(404).json({ error: 'Ticket not found' });
            }

            // If the user is an agent, verify they are assigned to it
            if (req.user.role === 'agent' && ticket.assigned_agent_id !== req.user.agent_uid) {
                return res.status(403).json({ error: 'Access denied. You can only view history for tickets assigned to you.' });
            }

            const history = await TicketModel.getHistory(id);
            res.json({ success: true, data: history });
        } catch (error) {
            console.error('Error fetching ticket history:', error);
            res.status(500).json({ error: 'Failed to retrieve ticket timeline' });
        }
    }

    static async addComment(req, res) {
        try {
            const uid = req.user.uid;
            const id = req.params.id;
            const author = req.user.name || 'Agent';
            const { comment } = req.body;

            if (!comment || !comment.trim()) {
                return res.status(400).json({ error: 'Comment content is required' });
            }

            const ticket = await TicketModel.findById(id, uid);
            if (!ticket) {
                return res.status(404).json({ error: 'Ticket not found' });
            }

            // If the user is an agent, verify they are assigned to it
            if (req.user.role === 'agent' && ticket.assigned_agent_id !== req.user.agent_uid) {
                return res.status(403).json({ error: 'Access denied. You can only add comments to tickets assigned to you.' });
            }

            await TicketModel.addHistory(id, 'Comment Added', author, comment);
            const history = await TicketModel.getHistory(id);

            res.json({ success: true, data: history });
        } catch (error) {
            console.error('Error adding ticket comment:', error);
            res.status(500).json({ error: 'Failed to submit comment' });
        }
    }

    static async getAgents(req, res) {
        try {
            const easyclientPool = getEasyClientPool();
            const uid = req.user.uid;
            
            // Query the core easyclient agents directory for this tenant
            const [users] = await easyclientPool.query(
                'SELECT uid, name, email FROM agents WHERE owner_uid = ?',
                [uid]
            );

            res.json({ success: true, data: users });
        } catch (error) {
            console.error('Error fetching agents:', error);
            res.status(500).json({ error: 'Failed to fetch support agents directory' });
        }
    }
}

module.exports = TicketController;
