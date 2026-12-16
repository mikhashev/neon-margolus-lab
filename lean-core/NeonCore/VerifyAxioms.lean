import NeonCore.Block
import NeonCore.Rules
import NeonCore.Torus
import NeonCore.LineMomentum

/-
  Axiom audit script verifying that all headline theorems across Block, Rules, LineMomentum
  and Torus depend solely on standard Lean axioms (`propext`, `Classical.choice`,
  `Quot.sound`) or zero axioms, with zero `sorryAx` and zero `Lean.ofReduceBool`.
-/

-- Block encoding & popcount4
#print axioms NeonCore.decode_encode
#print axioms NeonCore.encode_decode
#print axioms NeonCore.popcount4_encode

-- Rule bijectivity, inversion, conservation & 5 canonical Margolus rules
#print axioms NeonCore.invertRule_spec
#print axioms NeonCore.invertRule_preservesPopcount
#print axioms NeonCore.bbmRule_selfInverse
#print axioms NeonCore.bbmRule_bijective
#print axioms NeonCore.bbmRule_conserving
#print axioms NeonCore.rotationCwRule_bijective
#print axioms NeonCore.rotationCwRule_conserving
#print axioms NeonCore.rotationCwRule_order4
#print axioms NeonCore.crittersRule_bijective
#print axioms NeonCore.crittersRule_not_conserving
#print axioms NeonCore.crittersRule_order4
#print axioms NeonCore.hppGasRule_selfInverse
#print axioms NeonCore.hppGasRule_bijective
#print axioms NeonCore.hppGasRule_conserving
#print axioms NeonCore.hppGasRule_particleHoleSymmetry
#print axioms NeonCore.hppGasRule_swapsColumnPairSums
#print axioms NeonCore.hppGasRule_swapsRowPairSums
#print axioms NeonCore.singleRotationRule_not_swapsColumnPairSums
#print axioms NeonCore.applyEvenPartition_colSum
#print axioms NeonCore.applyPartition_true_colSum
#print axioms NeonCore.blockPartner_oddPartner_val
#print axioms NeonCore.twoStepPartnerIter_val
#print axioms NeonCore.twoStepPartnerIter_period
#print axioms NeonCore.stepForwardN_width_colSum
#print axioms NeonCore.hppGasRule_column_period
#print axioms NeonCore.applyEvenPartition_rowSum
#print axioms NeonCore.applyPartition_true_rowSum
#print axioms NeonCore.stepForwardN_height_rowSum
#print axioms NeonCore.hppGasRule_row_period
#print axioms NeonCore.stepForwardN_odd_colSum
#print axioms NeonCore.stepForwardN_odd_rowSum
#print axioms NeonCore.stepForwardN_colSum
#print axioms NeonCore.stepForwardN_rowSum
#print axioms NeonCore.hppGasRule_colSum
#print axioms NeonCore.hppGasRule_rowSum
#print axioms NeonCore.blockPartner_blockPartner
#print axioms NeonCore.stepForward_phase1_colSum
#print axioms NeonCore.stepForward_phase1_rowSum
#print axioms NeonCore.stepForwardN_phase1_colSum
#print axioms NeonCore.stepForwardN_phase1_rowSum
#print axioms NeonCore.stepForwardN_width_colSum_phase1
#print axioms NeonCore.stepForwardN_height_rowSum_phase1
#print axioms NeonCore.hppGasRule_column_period_anyPhase
#print axioms NeonCore.hppGasRule_row_period_anyPhase
#print axioms NeonCore.singleRotationRule_bijective
#print axioms NeonCore.singleRotationRule_conserving
#print axioms NeonCore.singleRotationRule_order4

-- Universal toroidal lattice invariants (all even W, H >= 2, all states, both phases, all n)
#print axioms NeonCore.shiftBwd_shiftFwd
#print axioms NeonCore.shiftFwd_shiftBwd
#print axioms NeonCore.liveCount_shiftFwd
#print axioms NeonCore.applyEvenPartition_inv
#print axioms NeonCore.applyEvenPartition_liveCount
#print axioms NeonCore.applyPartition_inv
#print axioms NeonCore.applyPartition_liveCount
#print axioms NeonCore.stepBackward_stepForward
#print axioms NeonCore.stepForward_stepBackward
#print axioms NeonCore.stepBackwardN_stepForwardN
#print axioms NeonCore.stepForwardN_stepBackwardN
#print axioms NeonCore.stepForward_preserves_liveCount
#print axioms NeonCore.stepForwardN_preserves_liveCount
#print axioms NeonCore.stepBackward_preserves_liveCount
#print axioms NeonCore.stepBackwardN_preserves_liveCount
#print axioms NeonCore.gridOfArray_arrayOfGrid

-- Line momentum along the diagonals (HPP-GAS) and the controls of the diagonal-mode plan
#print axioms NeonCore.cellA_encode
#print axioms NeonCore.cellB_encode
#print axioms NeonCore.cellC_encode
#print axioms NeonCore.cellD_encode
#print axioms NeonCore.hppGasRule_reversesMainLineMomentum
#print axioms NeonCore.hppGasRule_reversesAntiLineMomentum
#print axioms NeonCore.finPred_finSucc
#print axioms NeonCore.finSucc_finPred
#print axioms NeonCore.parityCount_blocks
#print axioms NeonCore.applyEvenPartition_mainLineMomentum
#print axioms NeonCore.applyEvenPartition_antiLineMomentum
#print axioms NeonCore.parityCount_shiftBwd
#print axioms NeonCore.parityCount_shiftBwd_lattice
#print axioms NeonCore.mainDiagonalWeight_block
#print axioms NeonCore.antiDiagonalWeight_block
#print axioms NeonCore.mainDiagonalWeight_succ
#print axioms NeonCore.antiDiagonalWeight_succ
#print axioms NeonCore.stepForward_stepForward_mainLineMomentum
#print axioms NeonCore.stepForward_stepForward_antiLineMomentum
#print axioms NeonCore.stepForwardN_double_mainLineMomentum
#print axioms NeonCore.stepForwardN_double_antiLineMomentum
#print axioms NeonCore.hppGasRule_mainLineMomentum
#print axioms NeonCore.hppGasRule_antiLineMomentum
#print axioms NeonCore.mainDiagonalLine_weight
#print axioms NeonCore.antiDiagonalLine_weight
#print axioms NeonCore.hppGasRule_mainDiagonalLine
#print axioms NeonCore.hppGasRule_antiDiagonalLine
#print axioms NeonCore.controlARule_bijective
#print axioms NeonCore.controlBRule_bijective
#print axioms NeonCore.controlARule_conserving
#print axioms NeonCore.controlBRule_conserving
#print axioms NeonCore.controlARule_particleHoleSymmetry
#print axioms NeonCore.controlBRule_particleHoleSymmetry
#print axioms NeonCore.controlARule_noFixedPoint
#print axioms NeonCore.controlBRule_noFixedPoint
#print axioms NeonCore.controlARule_not_swapsColumnPairSums
#print axioms NeonCore.controlBRule_not_swapsColumnPairSums
#print axioms NeonCore.controlARule_not_keepsColumnPairSums
#print axioms NeonCore.controlBRule_not_keepsColumnPairSums
#print axioms NeonCore.controlARule_not_swapsRowPairSums
#print axioms NeonCore.controlBRule_not_swapsRowPairSums
#print axioms NeonCore.controlARule_not_keepsRowPairSums
#print axioms NeonCore.controlBRule_not_keepsRowPairSums
#print axioms NeonCore.controlARule_not_reversesMainLineMomentum
#print axioms NeonCore.controlARule_not_keepsMainLineMomentum
#print axioms NeonCore.controlARule_not_reversesAntiLineMomentum
#print axioms NeonCore.controlARule_not_keepsAntiLineMomentum
#print axioms NeonCore.controlBRule_not_reversesMainLineMomentum
#print axioms NeonCore.controlBRule_not_keepsMainLineMomentum
#print axioms NeonCore.controlBRule_not_reversesAntiLineMomentum
#print axioms NeonCore.controlBRule_not_keepsAntiLineMomentum
#print axioms NeonCore.controlARule_commutes_rotationCw
