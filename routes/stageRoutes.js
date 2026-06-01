const express = require('express');
const router = express.Router();
const StageController = require('../controllers/stageController');

router.get('/', StageController.getStages);
router.post('/update', StageController.updateStages);

module.exports = router;
