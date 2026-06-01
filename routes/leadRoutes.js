const express = require('express');
const router = express.Router();
const LeadController = require('../controllers/leadController');
const StageController = require('../controllers/stageController');
const TaskController = require('../controllers/taskController');
const TicketController = require('../controllers/ticketController');
const authMiddleware = require('../middleware/authMiddleware');

// Apply auth middleware to all routes in this file
router.use(authMiddleware);

// All endpoints will be prefixed with /api in server.js
router.get('/dashboard', LeadController.getDashboardData);
router.get('/pipeline', LeadController.getPipeline);
router.post('/deals', LeadController.createDeal);
router.post('/leads', LeadController.createLead);
router.get('/leads', LeadController.getAllLeads);
router.get('/chats', LeadController.getChatsList);
router.delete('/leads/:id', LeadController.deleteLead);
router.post('/deals/move', LeadController.moveDealStage);
router.get('/leads/:id', LeadController.getLeadProfile);
router.get('/leads/:id/messages', LeadController.getLeadMessages);
router.post('/leads/:id/notes', LeadController.updateLeadNotes);
router.post('/leads/:id/messages', LeadController.addMessage);

// Stage routes
router.get('/stages', StageController.getStages);
router.post('/stages/update', StageController.updateStages);

// Task routes
router.get('/tasks', TaskController.getTasks);
router.post('/tasks', TaskController.createTask);
router.put('/tasks/:id/complete', TaskController.completeTask);
router.delete('/tasks/:id', TaskController.deleteTask);

// Support Ticket routes
router.get('/tickets', TicketController.getTickets);
router.post('/tickets', TicketController.createTicket);
router.put('/tickets/:id', TicketController.updateTicket);
router.get('/tickets/:id/history', TicketController.getTicketHistory);
router.post('/tickets/:id/comments', TicketController.addComment);
router.get('/agents', TicketController.getAgents);

module.exports = router;

