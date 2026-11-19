// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract Campaign is ReentrancyGuard {
    enum State {
        Funding,
        Active,
        Refundable,
        Completed
    }

    enum MilestoneState {
        Pending,
        Voting,
        Released,
        Rejected
    }

    struct Milestone {
        string description;
        uint16 allocationBps;
        string evidenceURI;
        bytes32 evidenceHash;
        uint64 votingEndsAt;
        uint256 yesWeight;
        uint256 noWeight;
        MilestoneState status;
        bool evidenceIsFile;
    }

    uint16 public constant BASIS_POINTS = 10_000;
    uint64 public constant MIN_FUNDING_DURATION = 1 days;
    uint64 public constant MAX_FUNDING_DURATION = 90 days;
    uint64 public constant VOTING_DURATION = 72 hours;
    uint64 public constant SUBMISSION_PERIOD = 30 days;
    uint256 public constant MAX_MILESTONES = 8;

    string public title;
    string public description;
    address payable public immutable creator;
    uint256 public immutable goalWei;
    uint64 public immutable fundingDeadline;
    State public state;
    uint256 public totalRaised;
    uint256 public fundingSnapshot;
    uint256 public currentMilestoneIndex;
    uint64 public submissionDeadline;
    uint256 public releasedTotal;
    uint256 public payoutLiability;
    uint256 public refundPoolSnapshot;
    uint256 public totalRefunded;

    Milestone[] private milestones;
    mapping(address backer => uint256 amount) public contributions;
    mapping(uint256 milestoneIndex => mapping(address voter => bool)) public hasVoted;
    mapping(address backer => bool) public refundClaimed;
    mapping(address recipient => uint256 amount) public withdrawablePayout;

    event ContributionReceived(address indexed backer, uint256 amount, uint256 totalRaised);
    event FundingClosed(uint256 totalRaised, uint256 snapshotTime);
    event FundingFailed(uint256 refundPool);
    event MilestoneSubmitted(
        uint256 indexed milestoneIndex,
        string evidenceURI,
        bytes32 evidenceHash,
        uint64 votingEndsAt
    );
    event VoteCast(uint256 indexed milestoneIndex, address indexed voter, bool support, uint256 weight);
    event MilestoneFinalized(
        uint256 indexed milestoneIndex,
        bool approved,
        bool quorumReached,
        uint256 yesWeight,
        uint256 noWeight
    );
    event FundsReleased(uint256 indexed milestoneIndex, address indexed creator, uint256 amount);
    event PayoutWithdrawn(address indexed creator, uint256 amount);
    event RefundsActivated(uint256 refundPool, uint256 contributionSnapshot);
    event RefundClaimed(address indexed backer, uint256 amount);
    event MilestoneSubmissionExpired(uint256 indexed milestoneIndex);
    event CampaignCompleted(uint256 totalReleased);

    error InvalidCampaign();
    error InvalidMilestones();
    error WrongState();
    error DeadlinePassed();
    error Unauthorized();
    error InvalidContribution();
    error InvalidEvidence();
    error InvalidVote();
    error DeadlineNotReached();
    error VotingOpen();
    error VotingClosed();
    error MilestoneNotExpired();
    error RefundUnavailable();
    error RefundAlreadyClaimed();
    error TransferFailed();
    error InvalidIndex();

    constructor(
        address payable creator_,
        string memory title_,
        uint256 goalWei_,
        uint64 fundingDeadline_,
        string[] memory milestoneDescriptions,
        uint16[] memory allocationsBps,
        string memory description_
    ) {
        if (
            creator_ == address(0) || bytes(title_).length == 0 || bytes(title_).length > 100
                || goalWei_ == 0 || bytes(description_).length > 1000
                || fundingDeadline_ < block.timestamp + MIN_FUNDING_DURATION
                || fundingDeadline_ > block.timestamp + MAX_FUNDING_DURATION
        ) revert InvalidCampaign();
        if (
            milestoneDescriptions.length == 0 || milestoneDescriptions.length > MAX_MILESTONES
                || milestoneDescriptions.length != allocationsBps.length
        ) revert InvalidMilestones();

        uint256 allocationTotal;
        for (uint256 i; i < milestoneDescriptions.length; ++i) {
            if (
                bytes(milestoneDescriptions[i]).length == 0 || bytes(milestoneDescriptions[i]).length > 200
                    || allocationsBps[i] == 0
            ) {
                revert InvalidMilestones();
            }
            allocationTotal += allocationsBps[i];
            milestones.push(
                Milestone({
                    description: milestoneDescriptions[i],
                    allocationBps: allocationsBps[i],
                    evidenceURI: "",
                    evidenceHash: bytes32(0),
                    votingEndsAt: 0,
                    yesWeight: 0,
                    noWeight: 0,
                    status: MilestoneState.Pending,
                    evidenceIsFile: false
                })
            );
        }
        if (allocationTotal != BASIS_POINTS) revert InvalidMilestones();

        creator = creator_;
        title = title_;
        description = description_;
        goalWei = goalWei_;
        fundingDeadline = fundingDeadline_;
        state = State.Funding;
    }

    function milestoneCount() external view returns (uint256) {
        return milestones.length;
    }

    function getMilestone(uint256 index) external view returns (Milestone memory) {
        if (index >= milestones.length) revert InvalidIndex();
        return milestones[index];
    }

    function contribute() external payable {
        if (state != State.Funding) revert WrongState();
        if (block.timestamp >= fundingDeadline) revert DeadlinePassed();
        if (msg.sender == creator || msg.value == 0 || msg.value > goalWei - totalRaised) {
            revert InvalidContribution();
        }

        contributions[msg.sender] += msg.value;
        totalRaised += msg.value;
        emit ContributionReceived(msg.sender, msg.value, totalRaised);

        if (totalRaised == goalWei) {
            state = State.Active;
            fundingSnapshot = totalRaised;
            currentMilestoneIndex = 0;
            submissionDeadline = uint64(block.timestamp) + SUBMISSION_PERIOD;
            emit FundingClosed(totalRaised, block.timestamp);
        }
    }

    function finalizeFundingFailure() external {
        if (state != State.Funding) revert WrongState();
        if (block.timestamp < fundingDeadline) revert DeadlineNotReached();
        _activateRefunds(true);
    }

    function submitMilestone(string calldata evidenceURI, bytes32 evidenceHash) external {
        if (evidenceHash != keccak256(bytes(evidenceURI))) revert InvalidEvidence();
        _submitMilestone(evidenceURI, evidenceHash, false);
    }

    /// @notice Commits to SHA-256 of the file bytes, rather than a hash of its URI.
    function submitMilestoneFile(string calldata evidenceURI, bytes32 contentHash) external {
        bytes memory expected = abi.encodePacked("/api/evidence/", _hexHash(contentHash));
        if (contentHash == bytes32(0) || keccak256(bytes(evidenceURI)) != keccak256(expected)) {
            revert InvalidEvidence();
        }
        _submitMilestone(evidenceURI, contentHash, true);
    }

    function _hexHash(bytes32 value) private pure returns (string memory) {
        bytes memory output = new bytes(64);
        bytes16 alphabet = "0123456789abcdef";
        for (uint256 i; i < 32; ++i) {
            output[i * 2] = alphabet[uint8(value[i]) >> 4];
            output[i * 2 + 1] = alphabet[uint8(value[i]) & 15];
        }
        return string(output);
    }

    function _submitMilestone(string calldata evidenceURI, bytes32 evidenceHash, bool isFile) private {
        if (msg.sender != creator) revert Unauthorized();
        if (state != State.Active) revert WrongState();
        if (block.timestamp >= submissionDeadline) revert MilestoneNotExpired();
        if (
            bytes(evidenceURI).length == 0 || bytes(evidenceURI).length > 512
        ) {
            revert InvalidEvidence();
        }

        Milestone storage milestone = milestones[currentMilestoneIndex];
        if (milestone.status != MilestoneState.Pending) revert WrongState();
        milestone.evidenceURI = evidenceURI;
        milestone.evidenceHash = evidenceHash;
        milestone.evidenceIsFile = isFile;
        milestone.votingEndsAt = uint64(block.timestamp) + VOTING_DURATION;
        milestone.status = MilestoneState.Voting;
        emit MilestoneSubmitted(currentMilestoneIndex, evidenceURI, evidenceHash, milestone.votingEndsAt);
    }

    function vote(bool support) external {
        if (state != State.Active || currentMilestoneIndex >= milestones.length) revert WrongState();
        Milestone storage milestone = milestones[currentMilestoneIndex];
        if (milestone.status != MilestoneState.Voting) revert WrongState();
        if (block.timestamp >= milestone.votingEndsAt) revert VotingClosed();
        uint256 weight = contributions[msg.sender];
        if (msg.sender == creator || weight == 0 || hasVoted[currentMilestoneIndex][msg.sender]) {
            revert InvalidVote();
        }

        hasVoted[currentMilestoneIndex][msg.sender] = true;
        if (support) milestone.yesWeight += weight;
        else milestone.noWeight += weight;
        emit VoteCast(currentMilestoneIndex, msg.sender, support, weight);

        if (milestone.yesWeight + milestone.noWeight == fundingSnapshot) {
            _finalizeMilestone(milestone, currentMilestoneIndex);
        }
    }

    function finalizeMilestone() external nonReentrant {
        if (state != State.Active || currentMilestoneIndex >= milestones.length) revert WrongState();
        Milestone storage milestone = milestones[currentMilestoneIndex];
        if (milestone.status != MilestoneState.Voting) revert WrongState();
        if (block.timestamp < milestone.votingEndsAt) revert VotingOpen();

        _finalizeMilestone(milestone, currentMilestoneIndex);
    }

    function _finalizeMilestone(Milestone storage milestone, uint256 finalizedIndex) private {
        uint256 votesCast = milestone.yesWeight + milestone.noWeight;
        bool quorumReached = votesCast * 2 >= fundingSnapshot;
        bool approved = quorumReached && milestone.yesWeight * 2 > votesCast;
        emit MilestoneFinalized(finalizedIndex, approved, quorumReached, milestone.yesWeight, milestone.noWeight);

        if (!approved) {
            milestone.status = MilestoneState.Rejected;
            _activateRefunds(false);
            return;
        }

        milestone.status = MilestoneState.Released;
        uint256 cumulativeBps = milestone.allocationBps;
        for (uint256 i; i < finalizedIndex; ++i) cumulativeBps += milestones[i].allocationBps;
        uint256 payoutTarget = goalWei * cumulativeBps / BASIS_POINTS;
        uint256 payout = payoutTarget - releasedTotal;
        if (payoutLiability + payout > address(this).balance) revert InvalidCampaign();

        releasedTotal = payoutTarget;
        payoutLiability += payout;
        withdrawablePayout[creator] += payout;
        if (finalizedIndex + 1 == milestones.length) {
            state = State.Completed;
            emit CampaignCompleted(releasedTotal);
        } else {
            currentMilestoneIndex = finalizedIndex + 1;
            submissionDeadline = uint64(block.timestamp) + SUBMISSION_PERIOD;
        }

        emit FundsReleased(finalizedIndex, creator, payout);
    }

    function expireMilestoneSubmission() external {
        if (state != State.Active || currentMilestoneIndex >= milestones.length) revert WrongState();
        if (block.timestamp < submissionDeadline) revert MilestoneNotExpired();
        if (milestones[currentMilestoneIndex].status != MilestoneState.Pending) revert WrongState();

        emit MilestoneSubmissionExpired(currentMilestoneIndex);
        _activateRefunds(false);
    }

    function claimRefund() external nonReentrant returns (uint256 amount) {
        if (state != State.Refundable || refundPoolSnapshot == 0 || fundingSnapshot == 0) {
            revert RefundUnavailable();
        }
        if (refundClaimed[msg.sender]) revert RefundAlreadyClaimed();
        uint256 contribution = contributions[msg.sender];
        if (contribution == 0) revert RefundUnavailable();
        uint256 remainingRefundPool = refundPoolSnapshot - totalRefunded;
        if (address(this).balance < payoutLiability + remainingRefundPool) revert InvalidCampaign();

        refundClaimed[msg.sender] = true;
        amount = contribution * refundPoolSnapshot / fundingSnapshot;
        totalRefunded += amount;
        (bool success,) = payable(msg.sender).call{value: amount}("");
        if (!success) revert TransferFailed();
        emit RefundClaimed(msg.sender, amount);
    }

    function withdrawPayout() external nonReentrant returns (uint256 amount) {
        if (msg.sender != creator) revert Unauthorized();
        amount = withdrawablePayout[creator];
        if (amount == 0) revert InvalidCampaign();

        uint256 remainingPayoutLiability = payoutLiability - amount;
        uint256 remainingRefundPool = state == State.Refundable ? refundPoolSnapshot - totalRefunded : 0;
        if (address(this).balance < amount + remainingPayoutLiability + remainingRefundPool) {
            revert InvalidCampaign();
        }

        withdrawablePayout[creator] = 0;
        payoutLiability = remainingPayoutLiability;
        (bool success,) = creator.call{value: amount}("");
        if (!success) revert TransferFailed();
        emit PayoutWithdrawn(creator, amount);
    }

    function _activateRefunds(bool fundingFailed) private {
        state = State.Refundable;
        if (fundingFailed) fundingSnapshot = totalRaised;
        refundPoolSnapshot = totalRaised - releasedTotal - totalRefunded;
        if (address(this).balance < payoutLiability + refundPoolSnapshot) revert InvalidCampaign();
        emit RefundsActivated(refundPoolSnapshot, fundingSnapshot);
        if (fundingFailed) emit FundingFailed(refundPoolSnapshot);
    }
}
