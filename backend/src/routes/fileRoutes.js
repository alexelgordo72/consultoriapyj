const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
router.use(authenticate);
const fileController = require('../controllers/fileController');

router.get('/:clientId', fileController.getFiles);
router.delete('/:fileId', fileController.deleteFile);

module.exports = router;
