// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract FUNDXPrototype {
    struct Campaign {
        uint256 id;
        address creator;
        string title;
        uint256 goalWei;
        uint64 deadline;
    }

    uint256 public campaignCount;
    mapping(uint256 campaignId => Campaign campaign) private campaigns;

    event CampaignProposed(
        uint256 indexed campaignId,
        address indexed creator,
        string title,
        uint256 goalWei,
        uint64 deadline
    );

    function createCampaign(
        string calldata title,
        uint256 goalWei,
        uint64 deadline
    ) external returns (uint256 campaignId) {
        require(bytes(title).length > 0, "Title required");
        require(goalWei > 0, "Goal must be positive");
        require(deadline > block.timestamp, "Deadline must be in the future");

        campaignId = campaignCount++;
        campaigns[campaignId] = Campaign({
            id: campaignId,
            creator: msg.sender,
            title: title,
            goalWei: goalWei,
            deadline: deadline
        });

        emit CampaignProposed(campaignId, msg.sender, title, goalWei, deadline);
    }

    function getCampaign(uint256 campaignId) external view returns (Campaign memory) {
        require(campaignId < campaignCount, "Campaign does not exist");
        return campaigns[campaignId];
    }
}