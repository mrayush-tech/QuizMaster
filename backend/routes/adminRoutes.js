const express = require('express');
const { param, body } = require('express-validator');
const { getStats, getStudents, getAllResults, resetUserPassword, listUsers, setBlocked, deleteUser, restoreUser } = require('../controllers/adminController');
const validate = require('../middleware/validate');
const { protect, authorize } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(protect, authorize('admin'));

router.get('/stats', getStats);
router.get('/students', getStudents);
router.get('/results', getAllResults);
router.get('/users', listUsers);
router.put('/users/:id/password', param('id').isMongoId().withMessage('Invalid user id'), validate, resetUserPassword);
router.put('/users/:id/block', param('id').isMongoId().withMessage('Invalid user id'), body('blocked').isBoolean().withMessage('blocked must be true or false'), validate, setBlocked);
router.delete('/users/:id', param('id').isMongoId().withMessage('Invalid user id'), validate, deleteUser);   // soft delete (archive)
router.post('/users/:id/restore', param('id').isMongoId().withMessage('Invalid user id'), validate, restoreUser);

module.exports = router;
