// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "../CampaignFactory.sol";
import "../Campaign.sol";

contract ReentrantCreator {
    address public campaignAddress;
    bool public reentryBlocked;

    function createCampaign(address factoryAddress, string calldata title, uint256 goal, uint64 deadline) external {
        string[] memory descriptions = new string[](1);
        descriptions[0] = "Deliver the project";
        uint16[] memory allocations = new uint16[](1);
        allocations[0] = 10_000;
        CampaignFactory factory = CampaignFactory(factoryAddress);
        factory.createCampaign(title, goal, deadline, descriptions, allocations);
        campaignAddress = factory.campaignAt(factory.campaignCount() - 1);
    }

    function withdrawPayout() external {
        Campaign(payable(campaignAddress)).withdrawPayout();
    }

    function submitMilestone(address campaign, string calldata evidence, bytes32 evidenceHash) external {
        Campaign(payable(campaign)).submitMilestone(evidence, evidenceHash);
    }

    receive() external payable {
        (bool success,) = campaignAddress.call(abi.encodeWithSignature("withdrawPayout()"));
        if (!success) reentryBlocked = true;
    }
}