// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "./Campaign.sol";

contract CampaignFactory {
    uint256 public campaignCount;
    address[] private campaigns;

    error InvalidMilestones();
    error InvalidCampaign();

    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed campaignAddress,
        address indexed creator,
        string title
    );

    function createCampaign(
        string calldata title,
        uint256 goalWei,
        uint64 fundingDeadline,
        string[] calldata milestoneDescriptions,
        uint16[] calldata allocationsBps
    ) external returns (address campaignAddress) {
        return _createCampaign(title, "", goalWei, fundingDeadline, milestoneDescriptions, allocationsBps);
    }

    function createCampaignWithDescription(
        string calldata title,
        string calldata description,
        uint256 goalWei,
        uint64 fundingDeadline,
        string[] calldata milestoneDescriptions,
        uint16[] calldata allocationsBps
    ) external returns (address campaignAddress) {
        return _createCampaign(title, description, goalWei, fundingDeadline, milestoneDescriptions, allocationsBps);
    }

    function _createCampaign(
        string memory title,
        string memory description,
        uint256 goalWei,
        uint64 fundingDeadline,
        string[] memory milestoneDescriptions,
        uint16[] memory allocationsBps
    ) private returns (address campaignAddress) {
        Campaign campaign = new Campaign(
            payable(msg.sender),
            title,
            goalWei,
            fundingDeadline,
            milestoneDescriptions,
            allocationsBps,
            description
        );
        uint256 campaignId = campaignCount++;
        campaignAddress = address(campaign);
        campaigns.push(campaignAddress);
        emit CampaignCreated(campaignId, campaignAddress, msg.sender, title);
    }

    function campaignAt(uint256 index) external view returns (address) {
        require(index < campaigns.length, "Campaign does not exist");
        return campaigns[index];
    }
}
