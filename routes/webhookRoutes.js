const express = require('express');
const router = express.Router();
const WebhookController = require('../controllers/webhookController');

router.post('/easyclient', WebhookController.handleIncomingWebhook);

module.exports = router;
