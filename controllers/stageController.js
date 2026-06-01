const StageModel = require('../models/StageModel');

class StageController {
    static async getStages(req, res) {
        try {
            const stages = await StageModel.findAll();
            res.json({ success: true, data: stages });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }

    static async updateStages(req, res) {
        try {
            const { stages } = req.body;
            
            // 1. Fetch existing stages
            const existingStages = await StageModel.findAll();
            const existingStageIds = existingStages.map(s => s.id);
            
            // 2. Identify incoming IDs
            const incomingStageIds = stages.map(s => s.id);

            // 3. Delete stages that are no longer present
            const stagesToDelete = existingStageIds.filter(id => !incomingStageIds.includes(id));
            for (const id of stagesToDelete) {
                await StageModel.delete(id);
            }

            // 4. Update existing or insert new stages
            for (let i = 0; i < stages.length; i++) {
                const stage = stages[i];
                const position = i + 1; // Enforce position based on array order
                
                if (existingStageIds.includes(stage.id)) {
                    // Update
                    await StageModel.update(stage.id, stage.name, stage.color, position);
                } else {
                    // Insert
                    await StageModel.create(stage.id, stage.name, stage.color, position);
                }
            }

            res.json({ success: true, message: 'Stages synchronized successfully' });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    }
}

module.exports = StageController;
