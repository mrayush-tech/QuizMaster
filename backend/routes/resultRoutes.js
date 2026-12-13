const express = require('express');
const { getMyResults, getAnalysis, getResultById } = require('../controllers/resultController');
const { protect, authorize } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(protect);

// NOTE: '/my' and '/analysis' must be declared before '/:id'
router.get('/my', authorize('student'), getMyResults);
router.get('/analysis', authorize('student'), getAnalysis);
router.get('/:id', getResultById); // ownership check is inside the controller

module.exports = router;
